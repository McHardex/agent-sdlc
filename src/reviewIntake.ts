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

function openPrJobs(jobs: JobRecord[]): JobRecord[] {
  const latest = latestByTicketId(jobs);
  const fromTickets = [...latest.values()].filter(
    (job) =>
      job.status === "pr_opened" &&
      job.repoUrl &&
      job.branch &&
      /^https:\/\/github\.com\/.+\/pull\/\d+/.test(job.detail),
  );

  // Also include pr_opened rows without ticketId (rare demos).
  const orphans = jobs.filter(
    (job) =>
      !job.ticketId &&
      job.status === "pr_opened" &&
      job.repoUrl &&
      job.branch &&
      /^https:\/\/github\.com\/.+\/pull\/\d+/.test(job.detail),
  );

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
  const jobs = openPrJobs(await memory.listJobs());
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
    const comments = await listComments({
      prUrl: job.detail,
      newerThan: job.createdAt,
    });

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
    return { picked, eventIds: [] as string[], count: 0, openPrs: jobs.length };
  }

  const sendResult = (await send(events)) as { ids?: string[] };
  await markSeen(newIds);

  return {
    picked,
    eventIds: sendResult.ids ?? [],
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
