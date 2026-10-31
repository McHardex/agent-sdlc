/**
 * Poll open agent PRs for new human review comments and emit worker/review.received.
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
  listSeenReviewCommentIds,
  markReviewCommentsSeen,
} from "./reviewSeen.ts";
import { log } from "./log.ts";

function allowedPrUrl(prUrl: string): boolean {
  // Skip demo / foreign repos left in local job memory from early tests.
  if (/github\.com\/example\//i.test(prUrl)) return false;
  const allowed = process.env.TRACKER_REPO?.trim().toLowerCase();
  if (!allowed) return true;
  const match = prUrl.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/\d+/i);
  return Boolean(match && match[1].toLowerCase() === allowed);
}

function isOpenPrJob(job: JobRecord): boolean {
  return Boolean(
    job.status === "pr_opened" &&
      job.repoUrl &&
      job.branch &&
      /^https:\/\/github\.com\/.+\/pull\/\d+/.test(job.detail) &&
      allowedPrUrl(job.detail),
  );
}

function openPrJobs(jobs: JobRecord[]): JobRecord[] {
  const latest = latestByTicketId(jobs);
  const fromTickets = [...latest.values()].filter(isOpenPrJob);

  // Also include pr_opened rows without ticketId (rare demos).
  const orphans = jobs.filter((job) => !job.ticketId && isOpenPrJob(job));

  const byPr = new Map<string, JobRecord>();
  for (const job of [...fromTickets, ...orphans]) {
    byPr.set(job.detail, job);
  }
  return [...byPr.values()];
}

export async function pollAndSendReviews({
  memory = defaultMemory,
  listComments = listPullRequestComments,
  listSeen = listSeenReviewCommentIds,
  markSeen = markReviewCommentsSeen,
  send = (events: Parameters<typeof inngest.send>[0]) => inngest.send(events),
}: {
  memory?: MemoryPort;
  listComments?: typeof listPullRequestComments;
  listSeen?: typeof listSeenReviewCommentIds;
  markSeen?: typeof markReviewCommentsSeen;
  send?: (events: Parameters<typeof inngest.send>[0]) => Promise<unknown>;
} = {}) {
  log.info("reviews", "Looking for new review comments");
  const jobs = openPrJobs(await memory.listJobs());
  log.info("reviews", "Open pull requests to watch", {
    count: jobs.length,
    prUrls: jobs.map((j) => j.detail),
  });
  const seen = await listSeen();
  const picked: Array<{
    prUrl: string;
    ticketId?: string;
    commentPreview: string;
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
    };
  }> = [];
  const newIds: string[] = [];

  for (const job of jobs) {
    let comments: Awaited<ReturnType<typeof listComments>>;
    try {
      comments = await listComments({
        prUrl: job.detail,
        newerThan: job.createdAt,
      });
    } catch (error) {
      log.warn("reviews", "Could not read comments on this pull request", {
        prUrl: job.detail,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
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
        },
      });
    }
  }

  if (events.length === 0) {
    log.info("reviews", "No new human comments");
    return { picked, eventIds: [] as string[], count: 0, openPrs: jobs.length };
  }

  const sendResult = (await send(events)) as { ids?: string[] };
  await markSeen(newIds);
  const eventIds = sendResult.ids ?? [];
  log.info("reviews", "Sent review comments to the worker", {
    count: events.length,
    eventIds,
    prUrls: picked.map((p) => p.prUrl),
  });

  return {
    picked,
    eventIds,
    count: events.length,
    openPrs: jobs.length,
  };
}

function printReviewIntakeResult(
  result: Awaited<ReturnType<typeof pollAndSendReviews>>,
) {
  console.log(`\nChecked ${result.openPrs} open PR(s) for new review comments.`);
  if (result.picked.length === 0) {
    console.log("Nothing new to send.\n");
    return;
  }

  console.log("\nSending to worker:");
  for (const item of result.picked) {
    const who = item.ticketId ? `${item.ticketId} ` : "";
    console.log(`  • ${who}${item.prUrl}`);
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
