import type { JobRecord, JobStatus } from "./ports.ts";

const IGNORED = new Set<JobStatus>(["ignored_duplicate"]);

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

/** Running with no agentId — claim never attached a Cloud Agent (zombie blocker). */
export const STALE_RUNNING_NO_AGENT_MS = Number(
  process.env.STALE_RUNNING_NO_AGENT_MS ?? 5 * 60_000,
);

/** True when a claim/queue row is old enough that we should stop trusting it. */
export function isStaleJob(job: JobRecord, now = Date.now()): boolean {
  const age = ageMs(job, now);
  if (job.status === "running") {
    if (!job.agentId && age >= STALE_RUNNING_NO_AGENT_MS) return true;
    return age >= STALE_RUNNING_MS;
  }
  if (job.status === "queued") return age >= STALE_QUEUED_MS;
  return false;
}

/**
 * Latest non-ignored row per ticketId (by createdAt).
 * Append-only memory keeps old "running" rows; only the latest status counts.
 * `abandoned` is intentionally *not* ignored — it unlocks a ticket after a stale claim.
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
 * All tickets whose latest status is still a fresh `running`.
 * Stale claims are ignored so one crashed job cannot block the queue.
 * Optional `now` keeps callers (and tests) off the wall clock.
 */
export function listActiveRunning(
  jobs: JobRecord[],
  now = Date.now(),
): JobRecord[] {
  const out: JobRecord[] = [];
  for (const job of latestByTicketId(jobs).values()) {
    if (job.status === "running" && !isStaleJob(job, now)) out.push(job);
  }
  return out;
}

/**
 * A ticket whose latest status is still a fresh `running`.
 * Prefer listActiveRunning when checking slot capacity.
 */
export function findActiveRunning(jobs: JobRecord[]): JobRecord | undefined {
  return listActiveRunning(jobs)[0];
}

export function countActiveRunning(jobs: JobRecord[]): number {
  return listActiveRunning(jobs).length;
}

export function isTicketRunning(
  jobs: JobRecord[],
  ticketId: string | undefined,
): boolean {
  if (!ticketId) return false;
  return listActiveRunning(jobs).some((j) => j.ticketId === ticketId);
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

/** Latest memory row for a PR URL (any status), by createdAt. */
export function latestJobByPrUrl({
  jobs,
  prUrl,
}: {
  jobs: JobRecord[];
  prUrl: string;
}): JobRecord | undefined {
  const forPr = jobs
    .filter(
      (job) => job.detail === prUrl && !IGNORED.has(job.status),
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return forPr[forPr.length - 1];
}

/**
 * Watchable open-PR memory for a URL (`pr_opened` only).
 * Returns undefined if latest is `pr_closed` / `pr_paused` (do not wake the coder).
 */
export function findJobByPrUrl({
  jobs,
  prUrl,
}: {
  jobs: JobRecord[];
  prUrl: string;
}): JobRecord | undefined {
  const latest = latestJobByPrUrl({ jobs, prUrl });
  if (!latest) return undefined;
  if (latest.status === "pr_closed" || latest.status === "pr_paused") {
    return undefined;
  }
  if (latest.status === "pr_opened") return latest;

  const forPr = jobs
    .filter((job) => job.detail === prUrl)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (let i = forPr.length - 1; i >= 0; i--) {
    const job = forPr[i]!;
    if (job.status === "pr_opened") return job;
    if (job.status === "pr_closed" || job.status === "pr_paused") break;
  }
  return undefined;
}

/** Bookkeeping row after a human resume — ticket is still live; do not prune its agent. */
export function isResumeAbandonedJob(job: JobRecord): boolean {
  return (
    job.status === "abandoned" && /human replied — resuming/i.test(job.detail)
  );
}

/** Whether this ticket should still reuse its Cloud Agent (not factory-done). */
export function ticketRetainsCloudAgent(
  jobs: JobRecord[],
  ticketId: string,
): boolean {
  const latest = latestByTicketId(jobs).get(ticketId);
  if (!latest) return false;
  if (isResumeAbandonedJob(latest)) return true;
  return [
    "running",
    "queued",
    "needs_you",
    "pr_opened",
    "pr_paused",
    "paused_budget",
  ].includes(latest.status);
}

/** Statuses that block Ticket Intake again for a ticket. */
export const BLOCKING_JOB_STATUSES = new Set<JobStatus>([
  "running",
  "queued",
  "pr_opened",
  "pr_paused",
  "pr_closed",
  "needs_you",
]);
