import type {
  CiPort,
  CoderPort,
  MemoryPort,
  NotifierPort,
  NotifyChoice,
  StartTaskResult,
} from "./ports.ts";
import { routeAttention } from "./attentionRouter.ts";
import { recordPrSpend } from "./budget.ts";
import { checkDefinitionOfDone } from "./dod.ts";
import {
  BLOCKING_JOB_STATUSES,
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
import { type CoderModelBand, type JevPort, type OutcomeKind } from "./jev.ts";
import { discoverCoderModelAllowlist } from "./coderModels.ts";
import { completeTaskSummary, shortSummary } from "./humanBrief.ts";
import { withJevSpendTicket } from "./jevSpendContext.ts";
import { buildNeedsYouNotify } from "./needsYouNotify.ts";
import { log } from "./log.ts";
import { ageMs, clearStaleJobs, isStaleJob } from "./staleJobs.ts";
import {
  extractGrillQuestion,
  formatGrillAsk,
  shouldSkipGrill,
} from "./ticketGrill.ts";
import {
  coderModeFromHumanAnswer,
  DEFAULT_MODE_QUESTION,
  formatModeAsk,
  humanAnsweredCoderMode,
} from "./coderMode.ts";
import { getEffectiveSettings, setRunState } from "./workspace.ts";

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
  /** Required — TypeSafe Jev (or hermetic test double). */
  jev: JevPort;
  coder: CoderPort;
  ci: CiPort;
  memory: MemoryPort;
  notifier: NotifierPort;
  ticketId?: string;
  /** When true, do not chain another drain (prevents deep recursion). */
  isDrain?: boolean;
};

/**
 * Core checklist for one ticket event:
 * dedupe → budget → Jev classify → queue-if-busy → claim → code → DoD → CI → notify → drain.
 * Jev is the decision PA; the coder only runs when Jev (or hard facts) say so.
 * Ticket text is the brief as-is (links/MCPs are the coder's concern).
 */
export async function runJob(input: RunJobInput): Promise<{
  status: string;
  detail: string;
}> {
  return withJevSpendTicket(input.ticketId, () => runJobBody(input));
}

async function runJobBody(input: RunJobInput): Promise<{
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
    jev,
    coder,
    ci,
    memory,
    notifier,
    ticketId,
    isDrain = false,
  } = input;

  const who = ticketId ?? eventId;
  const ticketSummary = shortSummary(text);
  const ticketBlurb = completeTaskSummary(text);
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

  let notifyPriority: "P0" | "P1" | "P2" | undefined;

  const maybeNotify = async ({
    outcome,
    title,
    body,
    choices,
    notifyTicketId,
  }: {
    outcome: OutcomeKind;
    title: string;
    body: string;
    choices?: NotifyChoice[];
    notifyTicketId?: string;
  }) => {
    await routeAttention({
      jev,
      notifier,
      outcome,
      title,
      body,
      scope: "job",
      who,
      ...(notifyPriority ? { priority: notifyPriority } : {}),
      ...(choices?.length ? { choices } : {}),
      ...(notifyTicketId ? { ticketId: notifyTicketId } : {}),
    });
  };

  const finish = async (
    status: string,
    detail: string,
    extras?: {
      branch?: string;
      agentId?: string;
      agentUrl?: string;
      activeRunId?: string;
      modelId?: string;
    },
  ) => {
    // Always say what happened — silent exits make the system feel broken.
    const plain =
      status === "pr_opened"
        ? "Pull request ready"
        :       status === "needs_you"
          ? "Needs your decision"
          : status === "ignored_noise"
            ? "Ignored as noise"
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
      ...(ticketSummary ? { summary: ticketSummary } : {}),
      ...(ticketBlurb ? { blurb: ticketBlurb } : {}),
      ...(notifyPriority ? { priority: notifyPriority } : {}),
      ...(status === "queued" ||
      status === "running" ||
      status === "needs_you"
        ? {
            repoUrl,
            ...(extras?.agentId ? { agentId: extras.agentId } : {}),
            ...(extras?.agentUrl ? { agentUrl: extras.agentUrl } : {}),
            ...(extras?.activeRunId ? { activeRunId: extras.activeRunId } : {}),
            ...(extras?.branch ? { branch: extras.branch } : {}),
            ...(extras?.modelId ? { modelId: extras.modelId } : {}),
          }
        : {}),
      ...(status === "pr_opened"
        ? {
            repoUrl,
            ...(extras?.branch ? { branch: extras.branch } : {}),
            ...(extras?.agentId ? { agentId: extras.agentId } : {}),
            ...(extras?.agentUrl ? { agentUrl: extras.agentUrl } : {}),
            ...(extras?.modelId ? { modelId: extras.modelId } : {}),
          }
        : {}),
    });

    if (status === "pr_opened") {
      // Issue comment first — survives even if the notify webhook is down.
      if (
        ticketId &&
        githubIssueNumber(ticketId) !== null &&
        !/github\.com\/example\//i.test(repoUrl)
      ) {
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
      const prior = ticketId
        ? latestByTicketId(await memory.listJobs()).get(ticketId)
        : undefined;
      const ping = buildNeedsYouNotify({
        ...(ticketId ? { ticketId } : {}),
        ask: detail,
        taskPreview: text.slice(0, 280),
        ...(prior?.agentUrl ? { agentUrl: prior.agentUrl } : {}),
        ...(status === "needs_you" && prior?.detail?.startsWith("http")
          ? { prUrl: prior.detail }
          : {}),
      });
      await maybeNotify({
        outcome: "needs_you",
        title: ping.title,
        body: ping.body,
        choices: ping.choices,
        ...(ticketId ? { notifyTicketId: ticketId } : {}),
      });
    }

    // F9/F11: budget pause must ping + flip GUI off "running".
    if (status === "paused_budget") {
      try {
        await setRunState("paused");
        log.info("job", "Operator runState → paused (budget)", {
          ticket: who,
          detail: detail.slice(0, 120),
        });
      } catch (error) {
        log.warn("job", "Could not pause operator runState after budget", {
          ticket: who,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      await maybeNotify({
        outcome: "paused_budget",
        title: "Paused — daily budget reached",
        body: [
          detail,
          "",
          "New tickets will not start until you raise the cap or wait for tomorrow, then Start again.",
          ticketId ? `Blocked ticket: ${ticketId}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        ...(ticketId ? { notifyTicketId: ticketId } : {}),
      });
    }

    return { status, detail };
  };

  // Cross-event dedupe: use the *latest* status for this ticket (memory is append-only).
  // Stale running/queued get abandoned first so a crashed claim cannot stick forever.
  if (ticketId && !isDrain) {
    await clearStaleJobs({ memory });
    const prior = latestByTicketId(await memory.listJobs()).get(ticketId);
    if (prior && BLOCKING_JOB_STATUSES.has(prior.status) && !isStaleJob(prior)) {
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

  const humanAlreadyAnswered = /##\s*Human answer\b/i.test(text);
  let decision = await jev.classify({ text });
  // Resume-after-reply: do not bounce the same question back to needs_you.
  if (humanAlreadyAnswered && decision.label === "needs_you") {
    log.info("job", "Human already answered — coding anyway", {
      ticket: who,
    });
    decision = {
      ...decision,
      label: "ready_to_code",
    };
  }
  notifyPriority = decision.priority;
  log.info("job", "Read the ticket", {
    ticket: who,
    decision:
      decision.label === "ready_to_code"
        ? "ready to code"
        : decision.label === "needs_you"
          ? "needs your decision"
          : "noise",
    priority: decision.priority,
  });

  if (decision.label === "noise") {
    const result = await finish("ignored_noise", "noise");
    if (!isDrain) await drainOldestQueued(input);
    return result;
  }

  if (decision.label === "needs_you") {
    const result = await finish("needs_you", text.slice(0, 240));
    if (!isDrain) await drainOldestQueued(input);
    return result;
  }

  // Layer 1 brake: ticket grill (async refinement) before spending a Cloud Agent.
  if (!shouldSkipGrill(text)) {
    const grill = await jev.grillTicket({
      text,
      priority: notifyPriority,
    });
    log.info("job", "Ticket grill", {
      ticket: who,
      action: grill.action,
      reason: grill.reason,
    });
    if (grill.action === "ask") {
      const question = extractGrillQuestion(text);
      const result = await finish(
        "needs_you",
        formatGrillAsk(question, text),
      );
      if (!isDrain) await drainOldestQueued(input);
      return result;
    }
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

  const codingBrief = text;

  const settings = await getEffectiveSettings();

  // Human already picked plan vs implement — do not re-ask or drop the ticket.
  const humanMode = coderModeFromHumanAnswer(text);
  let modePick =
    humanMode != null
      ? {
          action: humanMode,
          reason: `human:${humanMode}`,
        }
      : await jev.chooseCoderMode({
          text,
          priority: notifyPriority,
        });

  // After any human answer, never bounce mode needs_you again (classify already
  // forced ready_to_code). Default to agent when the reply did not name a mode.
  if (
    modePick.action === "needs_you" &&
    (/##\s*Human answer\b/i.test(text) || humanAnsweredCoderMode(text))
  ) {
    modePick = { action: "agent", reason: "human-answered:default-agent" };
  }

  log.info("job", "Jev picked coder mode", {
    ticket: who,
    action: modePick.action,
    reason: modePick.reason,
  });
  if (modePick.action === "needs_you") {
    const result = await finish(
      "needs_you",
      formatModeAsk(modePick.note || DEFAULT_MODE_QUESTION, text),
    );
    if (!isDrain) await drainOldestQueued(input);
    return result;
  }

  // Prefer live Cloud Agents catalog; optional profile overrides still win per band.
  const discovered = await discoverCoderModelAllowlist({
    apiKey: settings.cursorApiKey,
  });
  const allowlist: Partial<Record<CoderModelBand, string>> = {
    ...discovered.allowlist,
    ...(settings.coderModelCheap
      ? { cheap: settings.coderModelCheap }
      : {}),
    ...(settings.coderModelStandard
      ? { standard: settings.coderModelStandard }
      : {}),
    ...(settings.coderModelStrong
      ? { strong: settings.coderModelStrong }
      : {}),
  };
  // Hermetic tests / offline without network: keep a tiny fallback only when
  // AGENT_SDLC_DATA_DIR is set (test harness) or CODER_MODEL_ID is explicit.
  if (Object.keys(allowlist).length === 0) {
    const testFallback =
      process.env.AGENT_SDLC_DATA_DIR?.trim() ||
      process.env.CODER_MODEL_ID?.trim();
    if (testFallback && process.env.CODER_MODEL_ID?.trim()) {
      allowlist.standard = process.env.CODER_MODEL_ID.trim();
    } else if (process.env.AGENT_SDLC_DATA_DIR?.trim()) {
      allowlist.standard = "composer-2";
    }
  }

  let modelId: string | undefined;
  let modelBand: CoderModelBand | undefined;
  let modelReason = "cursor-account-default";
  if (Object.keys(allowlist).length > 0) {
    const modelPick = await jev.chooseCoderModel({
      text,
      priority: notifyPriority,
      allowlist,
      defaultBand: settings.coderModelDefaultBand,
    });
    modelId = modelPick.modelId;
    modelBand = modelPick.band;
    modelReason = modelPick.reason;
    log.info("job", "Jev picked a coder model", {
      ticket: who,
      band: modelBand,
      modelId,
      reason: modelReason,
    });
  } else {
    log.info("job", "Using Cursor account default coder model", {
      ticket: who,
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
      ...(modelId ? { modelId } : {}),
    });
    log.info("job", "Started work", { ticket: ticketId });
  }

  let lastError = "unknown coder error";
  let opened: StartTaskResult | null = null;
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
        opened = await coder.startTask({
          repoUrl,
          task: codingBrief,
          mode: modePick.action,
          ...(modelId ? { modelId } : {}),
        });
        if (ticketId && opened.agentId) {
          await memory.saveJob({
            eventId: `${eventId}-agent`,
            status: "running",
            detail: text,
            createdAt: new Date().toISOString(),
            ticketId,
            repoUrl,
            agentId: opened.agentId,
            ...(modelId ? { modelId } : {}),
            ...(opened.agentUrl ? { agentUrl: opened.agentUrl } : {}),
            ...(opened.activeRunId ? { activeRunId: opened.activeRunId } : {}),
            ...(opened.branch ? { branch: opened.branch } : {}),
          });
        }
        if (opened.needsHuman) {
          log.info("job", "Coder asked for a human decision", {
            ticket: who,
            question: opened.needsHuman.question.slice(0, 120),
            agentId: opened.agentId ?? null,
          });
          return finish("needs_you", opened.needsHuman.question, {
            ...(opened.branch ? { branch: opened.branch } : {}),
            ...(opened.agentId ? { agentId: opened.agentId } : {}),
            ...(opened.agentUrl ? { agentUrl: opened.agentUrl } : {}),
            ...(opened.activeRunId ? { activeRunId: opened.activeRunId } : {}),
            ...(modelId ? { modelId } : {}),
          });
        }
        if (!opened.prUrl) {
          throw new Error("Coder returned neither PR nor ASK_HUMAN");
        }
        log.info("job", "Coder opened a pull request", {
          ticket: who,
          prUrl: opened.prUrl,
          branch: opened.branch,
          ...(modelId ? { modelId } : {}),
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
          ...(modelId ? { modelId } : {}),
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
          ...(modelId ? { modelId } : {}),
        });
        needsCiFix = false;
      }

      // DoD criteria still come from the ticket text, not the enriched brief.
      const dod = checkDefinitionOfDone({
        prUrl: opened.prUrl!,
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
      // Ambiguous soft failures are judged by Jev (via createJudgingCi).
      const checks = await ci.observePullRequest({ prUrl: opened.prUrl! });
      const checkPlain =
        checks.outcome === "pass"
          ? "Checks look fine"
          : checks.outcome === "fail"
            ? "Checks failed"
            : checks.outcome === "needs_you"
              ? "Checks need a human decision"
              : "Checks still running";
      log.info("job", checkPlain, {
        ticket: who,
        outcome: checks.outcome,
        detail: checks.detail.slice(0, 120),
      });
      if (checks.outcome === "needs_you") {
        return finish("needs_you", checks.detail);
      }
      if (checks.outcome === "fail") {
        lastError = checks.detail;
        needsCiFix = true;
        continue;
      }

      // Conflicts often appear right after open (or when main moves). Wait out
      // GitHub's mergeable=null window, then ask the coder to rebase if dirty.
      const merge = await waitForPullRequestMergeState({
        prUrl: opened.prUrl!,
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
        ...(ticketId ? { ticketId } : {}),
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
    isDrain: true,
  });
}
