/**
 * Poll open agent PRs for new human review comments + merge conflicts,
 * then emit worker/review.received.
 */
import "dotenv/config";
import { inngest } from "./client.ts";
import type { JobRecord, MemoryPort } from "./ports.ts";
import { memory as defaultMemory } from "./memory.ts";
import { latestByTicketId } from "./jobState.ts";
import {
  isIgnorableReviewComment,
  listPullRequestComments,
} from "./githubReviews.ts";
import {
  conflictFollowUpComment,
  conflictSeenId,
  getPullRequestMergeState,
  type PrMergeState,
} from "./githubPrMerge.ts";
import {
  listSeenReviewCommentIds,
  markReviewCommentsSeen,
} from "./reviewSeen.ts";
import { loadPlugs } from "./plugs.ts";
import { reconcilePullRequests } from "./reconcilePrs.ts";
import { isAcceptingWork } from "./workspace.ts";
import { log } from "./log.ts";
import type { JudgePort } from "./judge.ts";

function allowedPrUrl(prUrl: string): boolean {
  // Skip demo placeholders left in local job memory from early tests.
  if (/github\.com\/example\//i.test(prUrl)) return false;
  return /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/i.test(prUrl);
}

/** Statuses that still need review/conflict polling (incl. CI-green stack layers). */
const WATCHABLE_PR_STATUSES = new Set([
  "pr_opened",
  "ci_green",
  "needs_review",
]);

function isOpenPrJob(job: JobRecord): boolean {
  return Boolean(
    WATCHABLE_PR_STATUSES.has(job.status) &&
      job.repoUrl &&
      job.branch &&
      /^https:\/\/github\.com\/.+\/pull\/\d+/.test(job.detail) &&
      allowedPrUrl(job.detail),
  );
}

async function openPrJobs(jobs: JobRecord[]): Promise<JobRecord[]> {
  // Latest-per-ticket alone drops lower stack layers once layer N+1 opens.
  const latest = latestByTicketId(jobs);
  const fromTickets = [...latest.values()].filter(isOpenPrJob);
  const orphans = jobs.filter((job) => !job.ticketId && isOpenPrJob(job));

  // Every open stack-layer PR must stay watched (Bugbot / humans on any layer).
  const { stackWatchCandidates } = await import("./promoteStackedPrs.ts");
  const { loadStackedPrManifest } = await import("./stackedPrs.ts");
  const stackRows: JobRecord[] = [];
  for (const cand of await stackWatchCandidates()) {
    if (!allowedPrUrl(cand.prUrl)) continue;
    const stack = await loadStackedPrManifest(cand.ticketId);
    const layer = stack?.layers.find((l) => l.index === cand.layerIndex);
    if (!stack || !layer?.branch || !layer.prUrl) continue;
    if (
      !["pr_opened", "ci_green", "needs_review", "coding"].includes(layer.status)
    ) {
      continue;
    }
    // Prefer a real memory row for this PR URL when present (agentId / createdAt).
    const fromMemory = [...jobs]
      .filter((j) => j.detail === layer.prUrl)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .at(-1);
    stackRows.push({
      eventId:
        fromMemory?.eventId ??
        `stack-watch:${cand.ticketId}:s${cand.layerIndex}`,
      status: fromMemory?.status ?? layer.status,
      detail: layer.prUrl,
      createdAt: fromMemory?.createdAt ?? layer.updatedAt,
      ticketId: cand.ticketId,
      repoUrl: stack.repoUrl,
      branch: layer.branch,
      ...(layer.agentId || fromMemory?.agentId
        ? { agentId: layer.agentId ?? fromMemory?.agentId }
        : {}),
      ...(layer.agentUrl || fromMemory?.agentUrl
        ? { agentUrl: layer.agentUrl ?? fromMemory?.agentUrl }
        : {}),
    });
  }

  const byPr = new Map<string, JobRecord>();
  for (const job of [...fromTickets, ...orphans, ...stackRows]) {
    byPr.set(job.detail, job);
  }
  return [...byPr.values()];
}

export async function pollAndSendReviews({
  memory = defaultMemory,
  listComments = listPullRequestComments,
  getMergeState = getPullRequestMergeState,
  listSeen = listSeenReviewCommentIds,
  markSeen = markReviewCommentsSeen, judge,
  send = (events: Parameters<typeof inngest.send>[0]) => inngest.send(events),
}: {
  memory?: MemoryPort;
  listComments?: typeof listPullRequestComments;
  getMergeState?: typeof getPullRequestMergeState;
  listSeen?: typeof listSeenReviewCommentIds;
  markSeen?: typeof markReviewCommentsSeen;
  judge?: JudgePort;
  send?: (events: Parameters<typeof inngest.send>[0]) => Promise<unknown>;
} = {}) {
  if (!(await isAcceptingWork())) {
    log.info("reviews", "Skipping — workspace not running");
    return {
      picked: [] as Array<{
        prUrl: string;
        ticketId?: string;
        commentPreview: string;
        kind?: "comment" | "conflict";
      }>,
      count: 0,
      openPrs: 0,
      conflicts: 0,
      eventIds: [] as string[],
      skippedNotRunning: true as const,
    };
  }

  log.info("reviews", "Looking for new review comments and merge conflicts");
  const plugs = judge ? null : await loadPlugs();
  const resolvedJudge = judge ?? plugs!.judge;
  // Hard-close merged/closed; Judge decides draft/pause/watch before we poll.
  await reconcilePullRequests({
    memory, judge: resolvedJudge,
    ...(plugs?.notifier ? { notifier: plugs.notifier } : {}),
    getMergeState,
  });
  const jobs = await openPrJobs(await memory.listJobs());
  log.info("reviews", "Open pull requests to watch", {
    count: jobs.length,
    prUrls: jobs.map((j) => j.detail),
  });
  const seen = await listSeen();
  const picked: Array<{
    prUrl: string;
    ticketId?: string;
    commentPreview: string;
    kind?: "comment" | "conflict";
  }> = [];
  const events: Array<{
    name: "worker/review.received";
    data: {
      repoUrl: string;
      branch: string;
      comment: string;
      prUrl: string;
      commentId: string;
      agentId?: string;
      commenterUser?: string;
    };
  }> = [];
  const newIds: string[] = [];

  for (const job of jobs) {
    let merge: PrMergeState | null = null;
    try {
      merge = await getMergeState({ prUrl: job.detail });
    } catch (error) {
      log.warn("reviews", "Could not read merge state on this pull request", {
        prUrl: job.detail,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    if (merge?.state === "closed") {
      log.info("reviews", "PR closed/merged — stopping watch", {
        prUrl: job.detail,
        ticket: job.ticketId ?? null,
      });
      // Flip latest status so openPrJobs drops this row next tick.
      await memory.saveJob({
        eventId: `pr-closed:${merge.number}`,
        status: "pr_closed",
        detail: job.detail,
        createdAt: new Date().toISOString(),
        ...(job.ticketId ? { ticketId: job.ticketId } : {}),
        ...(job.repoUrl ? { repoUrl: job.repoUrl } : {}),
        ...(job.branch ? { branch: job.branch } : {}),
        ...(job.agentId ? { agentId: job.agentId } : {}),
      });
      continue;
    }

    let comments: Awaited<ReturnType<typeof listComments>>;
    try {
      comments = await listComments({
        prUrl: job.detail,
        // Stack layer stamps move forward (ci_green etc.) — do not hide Bugbot
        // that landed earlier; reviewSeen dedupes. Ticket jobs keep the open-time cut.
        ...(job.eventId.startsWith("stack-watch:")
          ? {}
          : { newerThan: job.createdAt }),
      });
    } catch (error) {
      log.warn("reviews", "Could not read comments on this pull request", {
        prUrl: job.detail,
        error: error instanceof Error ? error.message : String(error),
      });
      comments = [];
    }

    for (const comment of comments) {
      if (isIgnorableReviewComment(comment)) continue;
      const id = `${comment.kind}:${comment.id}`;
      if (seen.has(id) || newIds.includes(id)) continue;

      newIds.push(id);
      picked.push({
        prUrl: job.detail,
        ticketId: job.ticketId,
        commentPreview: comment.body.slice(0, 80),
        kind: "comment",
      });
      events.push({
        name: "worker/review.received",
        data: {
          repoUrl: job.repoUrl as string,
          branch: job.branch as string,
          comment: comment.body,
          prUrl: job.detail,
          commentId: id,
          ...(job.agentId ? { agentId: job.agentId } : {}),
          ...(comment.user ? { commenterUser: comment.user } : {}),
        },
      });
    }

    if (merge?.conflicting) {
      const id = conflictSeenId(merge);
      if (!seen.has(id) && !newIds.includes(id)) {
        const comment = conflictFollowUpComment(merge);
        newIds.push(id);
        picked.push({
          prUrl: job.detail,
          ticketId: job.ticketId,
          commentPreview: comment.slice(0, 80),
          kind: "conflict",
        });
        log.info("reviews", "Merge conflicts on open pull request", {
          prUrl: job.detail,
          ticket: job.ticketId ?? null,
          mergeableState: merge.mergeableState,
        });
        events.push({
          name: "worker/review.received",
          data: {
            repoUrl: job.repoUrl as string,
            branch: job.branch as string,
            comment,
            prUrl: job.detail,
            commentId: id,
            ...(job.agentId ? { agentId: job.agentId } : {}),
          },
        });
      }
    }
  }

  if (events.length === 0) {
    log.info("reviews", "No new human comments or conflicts");
    return {
      picked,
      eventIds: [] as string[],
      count: 0,
      openPrs: jobs.length,
      conflicts: 0,
    };
  }

  const sendResult = (await send(events)) as { ids?: string[] };
  await markSeen(newIds);
  const eventIds = sendResult.ids ?? [];
  const conflicts = picked.filter((p) => p.kind === "conflict").length;
  log.info("reviews", "Sent review follow-ups to the worker", {
    count: events.length,
    conflicts,
    eventIds,
    prUrls: picked.map((p) => p.prUrl),
  });

  return {
    picked,
    eventIds,
    count: events.length,
    openPrs: jobs.length,
    conflicts,
  };
}

function printReviewIntakeResult(
  result: Awaited<ReturnType<typeof pollAndSendReviews>>,
) {
  console.log(
    `\nChecked ${result.openPrs} open PR(s) for new review comments / conflicts.`,
  );
  if (result.picked.length === 0) {
    console.log("Nothing new to send.\n");
    return;
  }

  console.log("\nSending to worker:");
  for (const item of result.picked) {
    const who = item.ticketId ? `${item.ticketId} ` : "";
    const tag = item.kind === "conflict" ? "conflict" : "comment";
    console.log(`  • [${tag}] ${who}${item.prUrl}`);
    console.log(`    “${item.commentPreview}”`);
  }
  if (result.eventIds.length > 0) {
    console.log("\nEvent ids:", result.eventIds.join(", "));
  }
  console.log("");
}

async function main() {
  printReviewIntakeResult(await pollAndSendReviews());
}

const isDirectRun = process.argv[1]?.endsWith("reviewIntake.ts");
if (isDirectRun) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
