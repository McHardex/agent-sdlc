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
  createRulesJev,
  type JevPort,
  type OutcomeKind,
} from "./jev.ts";

/** Statuses that mean “do not start this ticket again”. */
const ACTIVE_OR_DONE = new Set([
  "running",
  "queued",
  "pr_opened",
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

  if (seen.has(eventId)) {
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
    console.log(
      `job ${ticketId ?? eventId}: notify=${action} (${outcome}) — ${body.slice(0, 120)}`,
    );
  };

  const finish = async (
    status: string,
    detail: string,
    extras?: { branch?: string; agentId?: string },
  ) => {
    // Always say what happened — silent exits make the system feel broken.
    const who = ticketId ?? eventId;
    console.log(`job ${who}: ${status} — ${detail}`);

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
      await recordPrSpend();
      await maybeNotify({
        outcome: "pr_opened",
        title: "PR ready for your review",
        body: detail,
      });

      // On GitHub issues, leave a trail so the ticket timeline shows the PR.
      if (ticketId && githubIssueNumber(ticketId) !== null) {
        try {
          const noted = await commentOnGithubIssue({
            repoUrl,
            ticketId,
            body: `Opened a PR for review:\n${detail}`,
          });
          console.log("issue comment", noted.detail);
        } catch (error) {
          console.log(
            "issue comment failed",
            error instanceof Error ? error.message : String(error),
          );
        }
      }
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
  // Abandoned / old rows must not block a fresh run. Drain skips this gate.
  if (ticketId && !isDrain) {
    const prior = latestByTicketId(await memory.listJobs()).get(ticketId);
    if (prior && ACTIVE_OR_DONE.has(prior.status)) {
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
  console.log("classified", decision);

  if (decision.label !== "ready_to_code") {
    const result = await finish("needs_you", decision.label);
    if (!isDrain) await drainOldestQueued(input);
    return result;
  }

  // One coder at a time: park ready work as queued (keep task text + repo for resume).
  const active = findActiveRunning(await memory.listJobs());
  if (active && !isDrain) {
    return finish("queued", text);
  }

  // Enrich the coder brief with design context when the ticket points at a file.
  const codingBrief = await buildCodingBrief({
    text,
    design,
    designFileKey,
    designNodeId,
  });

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
  }

  let lastError = "unknown coder error";
  let opened: {
    prUrl: string;
    prBody: string;
    branch: string;
    agentId?: string;
  } | null = null;
  /** Only CI *failures* (not pending) should push a fix commit. */
  let needsCiFix = false;

  for (let attempt = 1; attempt <= MAX_CODER_ATTEMPTS; attempt++) {
    try {
      if (!opened) {
        opened = await coder.startTask({ repoUrl, task: codingBrief });
        needsCiFix = false;
      } else if (needsCiFix) {
        // Same PR/branch — red CI should not open a second PR.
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
        console.log(
          `coder attempt ${attempt}/${MAX_CODER_ATTEMPTS} failed DoD:`,
          lastError,
        );
        // Body is wrong on a fresh PR — abandon and let the next attempt open anew.
        opened = null;
        needsCiFix = false;
        continue;
      }

      // CI is observed, not owned. Pending checks (e.g. Bugbot) must not
      // block "PR ready" — Cloud Agents / humans can finish CI later.
      const checks = await ci.observePullRequest({ prUrl: opened.prUrl });
      if (checks.outcome === "fail") {
        lastError = checks.detail;
        console.log(
          `coder attempt ${attempt}/${MAX_CODER_ATTEMPTS} failed CI:`,
          lastError,
        );
        needsCiFix = true;
        continue;
      }
      if (checks.outcome === "pending") {
        console.log(
          `coder attempt ${attempt}/${MAX_CODER_ATTEMPTS} CI pending (still opening PR):`,
          checks.detail,
        );
      }

      const result = await finish("pr_opened", opened.prUrl, {
        branch: opened.branch,
        ...(opened.agentId ? { agentId: opened.agentId } : {}),
      });
      if (!isDrain) await drainOldestQueued(input);
      return result;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      console.log(
        `coder attempt ${attempt}/${MAX_CODER_ATTEMPTS} failed:`,
        lastError,
      );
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

  console.log("draining queued ticket", next.ticketId);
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
