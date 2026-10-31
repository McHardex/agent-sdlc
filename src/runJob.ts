import type {
  CiPort,
  CoderPort,
  ClassifierPort,
  DesignPort,
  MemoryPort,
  NotifierPort,
} from "./ports.ts";
import { recordPrSpend } from "./budget.ts";
import { checkDefinitionOfDone } from "./dod.ts";
import {
  findActiveRunning,
  findOldestQueued,
  latestByTicketId,
} from "./jobState.ts";
import {
  commentOnGithubIssue,
  githubIssueNumber,
} from "./githubIssueComment.ts";
import {
  conflictFollowUpComment,
  waitForPullRequestMergeState,
} from "./githubPrMerge.ts";
import {
  createRulesJev,
  type JevPort,
  type OutcomeKind,
} from "./jev.ts";
import { log } from "./log.ts";
import { ageMs, clearStaleJobs, isStaleJob } from "./staleJobs.ts";

/** Statuses that mean “do not start this ticket again” (fresh claims only). */
const ACTIVE_OR_DONE = new Set([
  "running",
  "queued",
  "pr_opened",
  "pr_closed",
  "needs_you",
]);

/** In-process guard against the same Inngest event id being handled twice. */
const seen = new Set<string>();

/** Hard cap so a flaky coder cannot burn the daily budget. */
const MAX_CODER_ATTEMPTS = 3;

type RunJobInput = {
  eventId: string;
  text: string;
  repoUrl: string;
  dailySpendUsd: number;
  dailyCapUsd: number;
  monthlySpendUsd: number;
  monthlyCapUsd: number;
  classifier: ClassifierPort;
  coder: CoderPort;
  ci: CiPort;
  memory: MemoryPort;
  notifier: NotifierPort;
  /** Optional Jev — owns notify judgment; defaults to rules stand-in. */
  jev?: JevPort;
  /** Optional — only used when the ticket references a design file. */
  design?: DesignPort;
  designFileKey?: string;
  designNodeId?: string;
  ticketId?: string;
  /** When true, do not chain another drain (prevents deep recursion). */
  isDrain?: boolean;
};

function figmaDesignUrl({
  fileKey,
  nodeId,
}: {
  fileKey: string;
  nodeId?: string;
}): string {
  if (!nodeId) return `https://www.figma.com/design/${fileKey}`;
  const nodeParam = encodeURIComponent(nodeId.replace(/:/g, "-"));
  return `https://www.figma.com/design/${fileKey}?node-id=${nodeParam}`;
}

/**
 * Brief carries Figma URL for MCP `get_design_context` on the coder.
 * No REST pre-fetch — MCP on Cloud Agents is how we get design context.
 */
async function buildCodingBrief({
  text,
  designFileKey,
  designNodeId,
}: {
  text: string;
  design?: DesignPort;
  designFileKey?: string;
  designNodeId?: string;
}): Promise<string> {
  if (!designFileKey) return text;

  const url = figmaDesignUrl({ fileKey: designFileKey, nodeId: designNodeId });
  return [
    text,
    "",
    "## Design context (MCP)",
    "Use Figma MCP get_design_context on this link (Cloud Agents / MCP-capable coder).",
    url,
  ].join("\n");
}

/**
 * Core checklist for one ticket event:
 * dedupe → budget → classify → queue-if-busy → design brief → claim → code → DoD → CI → notify → drain.
 */
export async function runJob(input: RunJobInput): Promise<{
  status: string;
  detail: string;
}> {
  const {
    eventId,
    text,
    repoUrl,
    dailySpendUsd,
    dailyCapUsd,
    monthlySpendUsd,
    monthlyCapUsd,
    classifier,
    coder,
    ci,
    memory,
    notifier,
    jev: jevPlug,
    design,
    designFileKey,
    designNodeId,
    ticketId,
    isDrain = false,
  } = input;

  const jev = jevPlug ?? {
    classify: (input) => classifier.classify(input),
    shouldNotify: createRulesJev().shouldNotify,
  };

  const who = ticketId ?? eventId;
  log.info("job", "Starting", {
    ticket: who,
    fromQueue: isDrain,
    preview: text.slice(0, 80),
  });

  if (seen.has(eventId)) {
    log.info("job", "Already handled this event", { ticket: who, eventId });
    return { status: "ignored_duplicate", detail: eventId };
  }
  seen.add(eventId);

  const maybeNotify = async ({
    outcome,
    title,
    body,
  }: {
    outcome: OutcomeKind;
    title: string;
    body: string;
  }) => {
    const action = await jev.shouldNotify({ outcome });
    if (action === "now") {
      await notifier.notify({ title, body });
      return;
    }
    log.debug("job", "Not pinging you", { ticket: who, outcome, action });
  };

  const finish = async (
    status: string,
    detail: string,
    extras?: { branch?: string; agentId?: string },
  ) => {
    // Always say what happened — silent exits make the system feel broken.
    const plain =
      status === "pr_opened"
        ? "Pull request ready"
        : status === "needs_you"
          ? "Needs your decision"
          : status === "queued"
            ? "Waiting in line"
            : status === "paused_budget"
              ? "Paused for budget"
              : status === "ignored_duplicate"
                ? "Skipped — already handled"
                : status;
    log.info("job", plain, {
      ticket: who,
      status,
      detail: detail.slice(0, 160),
      ...(extras?.branch ? { branch: extras.branch } : {}),
    });

    await memory.saveJob({
      eventId,
      status,
      detail,
      createdAt: new Date().toISOString(),
      ...(ticketId ? { ticketId } : {}),
      ...(status === "queued" || status === "running"
        ? {
            repoUrl,
            ...(designFileKey ? { designFileKey } : {}),
            ...(designNodeId ? { designNodeId } : {}),
          }
        : {}),
      ...(status === "pr_opened"
        ? {
            repoUrl,
            ...(extras?.branch ? { branch: extras.branch } : {}),
            ...(extras?.agentId ? { agentId: extras.agentId } : {}),
          }
        : {}),
    });

    if (status === "pr_opened") {
      // Issue comment first — survives even if the notify webhook is down.
      if (ticketId && githubIssueNumber(ticketId) !== null) {
        try {
          const noted = await commentOnGithubIssue({
            repoUrl,
            ticketId,
            body: `Opened a PR for review:\n${detail}`,
          });
          log.info("job", "Left a comment on the issue", {
            ticket: who,
            detail: noted.detail,
          });
        } catch (error) {
          log.warn("job", "Could not comment on the issue", {
            ticket: who,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      await maybeNotify({
        outcome: "pr_opened",
        title: "PR ready for your review",
        body: detail,
      });
    }

    if (status === "needs_you") {
      await maybeNotify({
        outcome: "needs_you",
        title: "I need a decision from you",
        body: `Ticket needs input (${detail}).`,
      });
    }

    return { status, detail };
  };

  // Cross-event dedupe: use the *latest* status for this ticket (memory is append-only).
  // Stale running/queued get abandoned first so a crashed claim cannot stick forever.
  if (ticketId && !isDrain) {
    await clearStaleJobs({ memory });
    const prior = latestByTicketId(await memory.listJobs()).get(ticketId);
    if (prior && ACTIVE_OR_DONE.has(prior.status) && !isStaleJob(prior)) {
      const ageMinutes = Math.round(ageMs(prior) / 60_000);
      if (prior.status === "running" || prior.status === "queued") {
        log.warn("job", "Still in progress — not starting again yet", {
          ticket: ticketId,
          status: prior.status,
          ageMinutes,
        });
      }
      return finish(
        "ignored_duplicate",
        `ticket ${ticketId} already ${prior.status}`,
      );
    }
  }

  if (monthlySpendUsd >= monthlyCapUsd) {
    return finish(
      "paused_budget",
      `month spent ${monthlySpendUsd} of ${monthlyCapUsd}`,
    );
  }

  if (dailySpendUsd >= dailyCapUsd) {
    return finish("paused_budget", `spent ${dailySpendUsd} of ${dailyCapUsd}`);
  }

  const decision = await jev.classify({ text });
  log.info("job", "Read the ticket", {
    ticket: who,
    decision:
      decision.label === "ready_to_code"
        ? "ready to code"
        : decision.label === "needs_you"
          ? "needs your decision"
          : "noise",
  });

  if (decision.label !== "ready_to_code") {
    const result = await finish("needs_you", decision.label);
    if (!isDrain) await drainOldestQueued(input);
    return result;
  }

  // One coder at a time: park ready work as queued (keep task text + repo for resume).
  const active = findActiveRunning(await memory.listJobs());
  if (active && !isDrain) {
    log.info("job", "Waiting behind another job", {
      ticket: who,
      waitingBehind: active.ticketId ?? active.eventId,
    });
    return finish("queued", text);
  }

  // Enrich the coder brief with design context when the ticket points at a file.
  const codingBrief = await buildCodingBrief({
    text,
    design,
    designFileKey,
    designNodeId,
  });
  if (designFileKey) {
    log.info("job", "Attached the design link", {
      ticket: who,
      designFileKey,
    });
  }

  // Claim before side effects so a parallel twin sees "running" in memory.
  if (ticketId) {
    await memory.saveJob({
      eventId,
      status: "running",
      detail: text,
      createdAt: new Date().toISOString(),
      ticketId,
      repoUrl,
      ...(designFileKey ? { designFileKey } : {}),
      ...(designNodeId ? { designNodeId } : {}),
    });
    log.info("job", "Started work", { ticket: ticketId });
  }

  let lastError = "unknown coder error";
  let opened: {
    prUrl: string;
    prBody: string;
    branch: string;
    agentId?: string;
    usage?: {
      totalTokens?: number;
      inputTokens?: number;
      outputTokens?: number;
      cacheReadTokens?: number;
      cacheWriteTokens?: number;
    };
    cost?: {
      rawCostCents?: number;
      chargedCents?: number;
    };
  } | null = null;
  /** Only CI *failures* (not pending) should push a fix commit. */
  let needsCiFix = false;
  /** Merge conflicts with base — same PR/branch follow-up. */
  let needsConflictFix = false;

  for (let attempt = 1; attempt <= MAX_CODER_ATTEMPTS; attempt++) {
    log.info("job", "Asking the coder to work", {
      ticket: who,
      attempt,
      of: MAX_CODER_ATTEMPTS,
      fixingChecks: needsCiFix,
      fixingConflicts: needsConflictFix,
    });
    try {
      if (!opened) {
        opened = await coder.startTask({ repoUrl, task: codingBrief });
        log.info("job", "Coder opened a pull request", {
          ticket: who,
          prUrl: opened.prUrl,
          branch: opened.branch,
        });
        needsCiFix = false;
        needsConflictFix = false;
      } else if (needsConflictFix) {
        log.info("job", "Asking the coder to resolve merge conflicts", {
          ticket: who,
          prUrl: opened.prUrl,
        });
        await coder.followUp({
          repoUrl,
          branch: opened.branch,
          comment: lastError,
          ...(opened.agentId ? { agentId: opened.agentId } : {}),
          prUrl: opened.prUrl,
        });
        needsConflictFix = false;
      } else if (needsCiFix) {
        // Same PR/branch — red CI should not open a second PR.
        log.info("job", "Asking the coder to fix failing checks", {
          ticket: who,
          prUrl: opened.prUrl,
        });
        await coder.followUp({
          repoUrl,
          branch: opened.branch,
          comment: `Fix CI failure: ${lastError}`,
          ...(opened.agentId ? { agentId: opened.agentId } : {}),
          prUrl: opened.prUrl,
        });
        needsCiFix = false;
      }

      // DoD criteria still come from the ticket text, not the enriched brief.
      const dod = checkDefinitionOfDone({
        prUrl: opened.prUrl,
        task: text,
        prBody: opened.prBody,
      });
      if (!dod.ok) {
        lastError = dod.reasons.join("; ");
        log.warn("job", "Pull request is missing required details", {
          ticket: who,
          reasons: lastError,
        });
        // Body is wrong on a fresh PR — abandon and let the next attempt open anew.
        opened = null;
        needsCiFix = false;
        needsConflictFix = false;
        continue;
      }

      // CI is observed, not owned. Pending checks (e.g. Bugbot) must not
      // block "PR ready" — Cloud Agents / humans can finish CI later.
      const checks = await ci.observePullRequest({ prUrl: opened.prUrl });
      const checkPlain =
        checks.outcome === "pass"
          ? "Checks look fine"
          : checks.outcome === "fail"
            ? "Checks failed"
            : "Checks still running";
      log.info("job", checkPlain, {
        ticket: who,
        outcome: checks.outcome,
        detail: checks.detail.slice(0, 120),
      });
      if (checks.outcome === "fail") {
        lastError = checks.detail;
        needsCiFix = true;
        continue;
      }

      // Conflicts often appear right after open (or when main moves). Wait out
      // GitHub's mergeable=null window, then ask the coder to rebase if dirty.
      const merge = await waitForPullRequestMergeState({
        prUrl: opened.prUrl,
      });
      if (merge?.conflicting) {
        lastError = conflictFollowUpComment(merge);
        log.warn("job", "Pull request has merge conflicts", {
          ticket: who,
          prUrl: opened.prUrl,
          mergeableState: merge.mergeableState,
          baseRef: merge.baseRef,
        });
        needsConflictFix = true;
        continue;
      }
      if (merge && merge.mergeable === null) {
        log.info(
          "job",
          "Merge state still computing — continuing; cron will catch conflicts",
          { ticket: who, prUrl: opened.prUrl },
        );
      }

      const spend = await recordPrSpend({
        cost: opened.cost,
        usage: opened.usage,
      });
      if (spend.skipped) {
        log.warn(
          "job",
          "No real cost yet from Cloud Agents — budget not updated",
          {
            ticket: who,
            daySpendUsd: spend.daySpendUsd,
            monthSpendUsd: spend.monthSpendUsd,
          },
        );
      } else {
        const sourcePlain =
          spend.source === "billed"
            ? "what Cursor charged"
            : spend.source === "list_price"
              ? "list price before discounts"
              : "token estimate (cost not settled yet)";
        log.info("job", "Recorded spend for this pull request", {
          ticket: who,
          addedUsd: spend.addedUsd,
          daySpendUsd: spend.daySpendUsd,
          monthSpendUsd: spend.monthSpendUsd,
          basedOn: sourcePlain,
        });
      }

      const result = await finish("pr_opened", opened.prUrl, {
        branch: opened.branch,
        ...(opened.agentId ? { agentId: opened.agentId } : {}),
      });
      if (!isDrain) await drainOldestQueued(input);
      return result;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      log.error("job", "Coder hit an error", {
        ticket: who,
        attempt,
        error: lastError,
      });
      // Hard failure mid-flight: next attempt starts clean if we never opened.
    }
  }

  const failed = await finish(
    "needs_you",
    `coder failed ${MAX_CODER_ATTEMPTS} times: ${lastError}`,
  );
  if (!isDrain) await drainOldestQueued(input);
  return failed;
}

/** After a coding slot frees, run the oldest queued ticket once. */
async function drainOldestQueued(input: RunJobInput) {
  const jobs = await input.memory.listJobs();
  if (findActiveRunning(jobs)) return;

  const next = findOldestQueued(jobs);
  if (!next?.ticketId || !next.repoUrl) return;

  log.info("job", "Starting the next waiting ticket", {
    ticket: next.ticketId,
  });
  await runJob({
    ...input,
    eventId: `drain-${next.ticketId}-${Date.now()}`,
    text: next.detail,
    repoUrl: next.repoUrl,
    ticketId: next.ticketId,
    designFileKey: next.designFileKey,
    designNodeId: next.designNodeId,
    isDrain: true,
  });
}
