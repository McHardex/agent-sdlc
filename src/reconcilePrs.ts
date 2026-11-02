/**
 * Keep remembered PRs honest: hard-close when gone/merged; otherwise ask Jev
 * whether to watch, pause (e.g. draft), close, or ask the human.
 */
import type { JobRecord, JobStatus, MemoryPort } from "./ports.ts";
import type { JevPort } from "./jev.ts";
import { latestByTicketId } from "./jobState.ts";
import {
  getPullRequestMergeState,
  type PrMergeState,
} from "./githubPrMerge.ts";
import { routeAttention } from "./attentionRouter.ts";
import type { NotifierPort } from "./ports.ts";
import { log } from "./log.ts";

function isPrUrl(detail: string): boolean {
  return /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/i.test(detail);
}

/** PRs we may still need to manage or re-judge (active watch + paused drafts). */
function watchCandidates(jobs: JobRecord[]): JobRecord[] {
  const latest = latestByTicketId(jobs);
  const interesting = (job: JobRecord) =>
    (job.status === "pr_opened" || job.status === "pr_paused") &&
    isPrUrl(job.detail);

  const fromTickets = [...latest.values()].filter(interesting);
  const orphans = jobs.filter((job) => !job.ticketId && interesting(job));
  const byPr = new Map<string, JobRecord>();
  for (const job of [...fromTickets, ...orphans]) {
    byPr.set(job.detail, job);
  }
  return [...byPr.values()];
}

function appendStatus(
  memory: MemoryPort,
  job: JobRecord,
  status: JobStatus,
  detail: string,
  eventId: string,
): Promise<void> {
  return memory.saveJob({
    eventId,
    status,
    detail,
    createdAt: new Date().toISOString(),
    ...(job.ticketId ? { ticketId: job.ticketId } : {}),
    ...(job.repoUrl ? { repoUrl: job.repoUrl } : {}),
    ...(job.branch ? { branch: job.branch } : {}),
    ...(job.agentId ? { agentId: job.agentId } : {}),
  });
}

export type ReconcileResult = {
  closed: JobRecord[];
  paused: JobRecord[];
  resumed: JobRecord[];
  needsYou: JobRecord[];
};

/**
 * Reconcile remembered PRs against GitHub + Jev.
 * - Missing / merged / closed → pr_closed (no Jev)
 * - Still open → Jev decides watch | pause | close | needs_you
 */
export async function reconcilePullRequests({
  memory,
  jev,
  notifier,
  getMergeState = getPullRequestMergeState,
}: {
  memory: MemoryPort;
  jev: JevPort;
  notifier?: NotifierPort;
  getMergeState?: typeof getPullRequestMergeState;
}): Promise<ReconcileResult> {
  const result: ReconcileResult = {
    closed: [],
    paused: [],
    resumed: [],
    needsYou: [],
  };

  const candidates = watchCandidates(await memory.listJobs());

  for (const job of candidates) {
    let lookup: Awaited<ReturnType<typeof getMergeState>>;
    try {
      lookup = await getMergeState({ prUrl: job.detail });
    } catch (error) {
      log.warn("memory", "Could not reconcile pull request state", {
        prUrl: job.detail,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    // Hard facts — no judgment needed (only explicit not_found or closed on GitHub).
    if (lookup.kind === "not_found") {
      await appendStatus(
        memory,
        job,
        "pr_closed",
        job.detail,
        `pr-closed:${job.detail}`,
      );
      result.closed.push(job);
      log.info("memory", "PR no longer open — cleared from active memory", {
        prUrl: job.detail,
        ticket: job.ticketId ?? null,
        reason: "missing",
      });
      continue;
    }

    const merge = lookup.state;
    if (merge.state === "closed" || merge.merged) {
      await appendStatus(
        memory,
        job,
        "pr_closed",
        job.detail,
        `pr-closed:${merge.number}`,
      );
      result.closed.push(job);
      log.info("memory", "PR no longer open — cleared from active memory", {
        prUrl: job.detail,
        ticket: job.ticketId ?? null,
        reason: merge.merged ? "merged" : "closed",
      });
      continue;
    }

    const currentStatus =
      job.status === "pr_paused" ? ("pr_paused" as const) : ("pr_opened" as const);

    let judgment;
    try {
      judgment = await jev.judgePullRequest({
        prUrl: job.detail,
        ...(job.ticketId ? { ticketId: job.ticketId } : {}),
        currentStatus,
        github: {
          state: merge.state,
          draft: merge.draft,
          merged: merge.merged,
          mergeable: merge.mergeable,
          mergeableState: merge.mergeableState,
          conflicting: merge.conflicting,
          ...(merge.title ? { title: merge.title } : {}),
        },
      });
    } catch (error) {
      log.warn("memory", "Jev could not judge pull request — leaving as-is", {
        prUrl: job.detail,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    log.info("memory", "Jev judged pull request", {
      prUrl: job.detail,
      ticket: job.ticketId ?? null,
      draft: merge.draft,
      action: judgment.action,
      reason: judgment.reason,
      was: currentStatus,
    });

    if (judgment.action === "watch") {
      if (currentStatus === "pr_paused") {
        await appendStatus(
          memory,
          job,
          "pr_opened",
          job.detail,
          `pr-watch:${merge.number}`,
        );
        result.resumed.push(job);
      }
      continue;
    }

    if (judgment.action === "pause") {
      if (currentStatus !== "pr_paused") {
        await appendStatus(
          memory,
          job,
          "pr_paused",
          job.detail,
          `pr-pause:${merge.number}`,
        );
        result.paused.push(job);
      }
      continue;
    }

    if (judgment.action === "close") {
      await appendStatus(
        memory,
        job,
        "pr_closed",
        job.detail,
        `pr-close-jev:${merge.number}`,
      );
      result.closed.push(job);
      continue;
    }

    // needs_you
    await appendStatus(
      memory,
      job,
      "needs_you",
      `PR needs a decision (${merge.draft ? "draft" : "open"}): ${job.detail}`,
      `pr-ask:${merge.number}`,
    );
    result.needsYou.push(job);

    const title = "I need a decision about a pull request";
    const body = [
      job.ticketId ? `Ticket ${job.ticketId}` : null,
      job.detail,
      merge.draft ? "GitHub: draft PR" : "GitHub: open PR",
      judgment.reason,
    ]
      .filter(Boolean)
      .join("\n");

    if (notifier) {
      await routeAttention({
        jev,
        notifier,
        outcome: "needs_you",
        title,
        body,
        scope: "memory",
        ...(job.ticketId ? { ticketId: job.ticketId, who: job.ticketId } : {}),
      });
    }
  }

  log.info("memory", "Pull request reconcile finished", {
    candidates: candidates.length,
    closed: result.closed.length,
    paused: result.paused.length,
    resumed: result.resumed.length,
    needsYou: result.needsYou.length,
  });

  return result;
}

