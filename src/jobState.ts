import type { JobRecord } from "./ports.ts";

const IGNORED = new Set(["ignored_duplicate"]);

/** Cloud Agents wait ≤25m; allow a little headroom before calling it dead. */
export const STALE_RUNNING_MS = Number(
  process.env.STALE_RUNNING_MS ?? 40 * 60_000,
);

/** Queued work can sit overnight; still must not block forever. */
export const STALE_QUEUED_MS = Number(
  process.env.STALE_QUEUED_MS ?? 24 * 60 * 60_000,
);

export function ageMs(job: JobRecord, now = Date.now()): number {
  const t = Date.parse(job.createdAt);
  return Number.isFinite(t) ? Math.max(0, now - t) : 0;
}

/** True when a claim/queue row is old enough that we should stop trusting it. */
export function isStaleJob(job: JobRecord, now = Date.now()): boolean {
  const age = ageMs(job, now);
  if (job.status === "running") return age >= STALE_RUNNING_MS;
  if (job.status === "queued") return age >= STALE_QUEUED_MS;
  return false;
}

/**
 * Latest non-ignored row per ticketId (by createdAt).
 * Append-only memory keeps old "running" rows; only the latest status counts.
 * `abandoned` is intentionally *not* ignored — it is the clear signal that
 * unlocks a ticket after a stale claim.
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

/**
 * A ticket whose latest status is still a fresh `running`.
 * Stale claims are ignored here so one crashed job cannot block the queue;
 * intake also appends `abandoned` via clearStaleJobs.
 */
export function findActiveRunning(jobs: JobRecord[]): JobRecord | undefined {
  for (const job of latestByTicketId(jobs).values()) {
    if (job.status === "running" && !isStaleJob(job)) return job;
  }
  return undefined;
}

/** Oldest ticket whose latest status is `queued` and that still has a repoUrl. */
export function findOldestQueued(jobs: JobRecord[]): JobRecord | undefined {
  const queued = [...latestByTicketId(jobs).values()]
    .filter(
      (job) => job.status === "queued" && job.repoUrl && !isStaleJob(job),
    )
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
