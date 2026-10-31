import type { JobRecord } from "./ports.ts";

const IGNORED = new Set(["ignored_duplicate"]);

/**
 * Latest non-ignored row per ticketId (by createdAt).
 * Append-only memory keeps old "running" rows; only the latest status counts.
 */
export function latestByTicketId(jobs: JobRecord[]): Map<string, JobRecord> {
  const map = new Map<string, JobRecord>();
  for (const job of jobs) {
    if (!job.ticketId || IGNORED.has(job.status)) continue;
    const prev = map.get(job.ticketId);
    if (!prev || prev.createdAt <= job.createdAt) {
      map.set(job.ticketId, job);
    }
  }
  return map;
}

/** A ticket whose latest status is still `running`. */
export function findActiveRunning(jobs: JobRecord[]): JobRecord | undefined {
  for (const job of latestByTicketId(jobs).values()) {
    if (job.status === "running") return job;
  }
  return undefined;
}

/** Oldest ticket whose latest status is `queued` and that still has a repoUrl. */
export function findOldestQueued(jobs: JobRecord[]): JobRecord | undefined {
  const queued = [...latestByTicketId(jobs).values()]
    .filter((job) => job.status === "queued" && job.repoUrl)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return queued[0];
}

/** Latest pr_opened job for a PR URL (for review follow-ups / agentId). */
export function findJobByPrUrl({
  jobs,
  prUrl,
}: {
  jobs: JobRecord[];
  prUrl: string;
}): JobRecord | undefined {
  const matches = jobs
    .filter(
      (job) =>
        job.status === "pr_opened" &&
        job.detail === prUrl &&
        !IGNORED.has(job.status),
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return matches[matches.length - 1];
}
