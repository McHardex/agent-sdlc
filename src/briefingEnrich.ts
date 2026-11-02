/**
 * Enrich job rows with titles/blurbs (memory or GitHub) for human digests.
 */
import {
  fetchIssueMeta,
  fetchPullRequestMeta,
} from "./githubTitles.ts";
import {
  blurbFromJob,
  completeTaskSummary,
  shortSummary,
  summaryFromJob,
  ticketLabel,
} from "./humanBrief.ts";
import type { JobRecord } from "./ports.ts";

function isOurPullRequest(detail: string): boolean {
  if (/github\.com\/example\//i.test(detail)) return false;
  return /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/i.test(detail);
}

export type JobContext = {
  summary?: string;
  blurb?: string;
};

export async function enrichJobContexts(
  jobs: JobRecord[],
): Promise<Map<string, JobContext>> {
  const out = new Map<string, JobContext>();
  await Promise.all(
    jobs.map(async (job) => {
      const key = ticketLabel(job);
      let summary = summaryFromJob(job);
      let blurb = blurbFromJob(job);

      if ((!summary || !blurb) && isOurPullRequest(job.detail)) {
        const meta = await fetchPullRequestMeta(job.detail);
        if (!summary && meta?.title) summary = shortSummary(meta.title);
        if (!blurb && meta?.body) {
          blurb = completeTaskSummary(meta.body, {
            ...(meta.title ? { title: meta.title } : {}),
          });
        }
        if (!blurb && meta?.title) {
          blurb = completeTaskSummary(meta.title);
        }
      }

      if ((!summary || !blurb) && job.ticketId && job.repoUrl) {
        const meta = await fetchIssueMeta(job.repoUrl, job.ticketId);
        if (!summary && meta?.title) summary = shortSummary(meta.title);
        if (!blurb && meta?.body) {
          blurb = completeTaskSummary(meta.body, {
            ...(meta.title ? { title: meta.title } : {}),
          });
        }
        if (!blurb && meta?.title) {
          blurb = completeTaskSummary(meta.title);
        }
      }

      out.set(key, {
        ...(summary ? { summary } : {}),
        ...(blurb ? { blurb } : {}),
      });
    }),
  );
  return out;
}

export function contextFor(
  job: JobRecord,
  contexts: Map<string, JobContext>,
): JobContext {
  return contexts.get(ticketLabel(job)) ?? {
    ...(summaryFromJob(job) ? { summary: summaryFromJob(job) } : {}),
    ...(blurbFromJob(job) ? { blurb: blurbFromJob(job) } : {}),
  };
}
