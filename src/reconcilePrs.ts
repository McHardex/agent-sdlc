/**
 * Keep remembered PRs honest: hard-close when gone/merged; otherwise ask Judge
 * whether to watch, pause (e.g. draft), close, or ask the human.
 */
import type { JobRecord, JobStatus, MemoryPort } from "./ports.ts";
import type { JudgePort } from "./judge.ts";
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
async function watchCandidates(jobs: JobRecord[]): Promise<JobRecord[]> {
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

  // Stack layers may not be the latest job row for a ticket — still watch them.
  try {
    const { stackWatchCandidates } = await import("./promoteStackedPrs.ts");
    for (const layer of await stackWatchCandidates()) {
      if (byPr.has(layer.prUrl)) continue;
      const prior = jobs.find((j) => j.detail === layer.prUrl);
      byPr.set(layer.prUrl, {
        eventId: prior?.eventId ?? `stack-watch-${layer.ticketId}-${layer.layerIndex}`,
        status: prior?.status === "pr_paused" ? "pr_paused" : "pr_opened",
        detail: layer.prUrl,
        createdAt: prior?.createdAt ?? new Date().toISOString(),
        ticketId: layer.ticketId,
        ...(prior?.repoUrl ? { repoUrl: prior.repoUrl } : {}),
        ...(prior?.branch ? { branch: prior.branch } : {}),
        ...(prior?.agentId ? { agentId: prior.agentId } : {}),
        stackedPrId: layer.ticketId,
        stackedPrLayer: layer.layerIndex,
      });
    }
  } catch {
    // stacks optional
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
 * Reconcile remembered PRs against GitHub + Judge.
 * - Missing / merged / closed → pr_closed (no Judge)
 * - Still open → Judge decides watch | pause | close | needs_you
 */
export async function reconcilePullRequests({
  memory, judge,
  notifier,
  getMergeState = getPullRequestMergeState,
}: {
  memory: MemoryPort;
  judge: JudgePort;
  notifier?: NotifierPort;
  getMergeState?: typeof getPullRequestMergeState;
}): Promise<ReconcileResult> {
  const result: ReconcileResult = {
    closed: [],
    paused: [],
    resumed: [],
    needsYou: [],
  };

  const candidates = await watchCandidates(await memory.listJobs());

  for (const job of candidates) {
    let merge: PrMergeState | null = null;
    try {
      merge = await getMergeState({ prUrl: job.detail });
    } catch (error) {
      log.warn("memory", "Could not reconcile pull request state", {
        prUrl: job.detail,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    // Hard facts — no judgment needed.
    if (!merge || merge.state === "closed" || merge.merged) {
      await appendStatus(
        memory,
        job,
        "pr_closed",
        job.detail,
        `pr-closed:${merge?.number ?? job.detail}`,
      );
      result.closed.push(job);
      log.info("memory", "PR no longer open — cleared from active memory", {
        prUrl: job.detail,
        ticket: job.ticketId ?? null,
        reason: merge ? (merge.merged ? "merged" : "closed") : "missing",
      });
      continue;
    }

    const currentStatus =
      job.status === "pr_paused" ? ("pr_paused" as const) : ("pr_opened" as const);

    let judgment;
    try {
      judgment = await judge.judgePullRequest({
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
      log.warn("memory", "Judge could not judge pull request — leaving as-is", {
        prUrl: job.detail,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    log.info("memory", "Judge judged pull request", {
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
        `pr-close-judge:${merge.number}`,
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
        judge,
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

