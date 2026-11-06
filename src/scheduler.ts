/**
 * Pick-next scheduler: priority bands + independence vs running tickets.
 * Concurrency ceiling comes from workspace maxCloudAgentSeats (attention, not spend).
 */
import type { JobRecord, Priority } from "./ports.ts";
import {
  isStaleJob,
  latestByTicketId,
  listActiveRunning,
} from "./jobState.ts";

const PRIORITY_RANK: Record<Priority, number> = { P0: 0, P1: 1, P2: 2 };

/** Lower = more urgent for pick-next. */
const QUEUE_KIND_RANK: Record<NonNullable<JobRecord["queueKind"]>, number> = {
  review: 0,
  promote: 1,
  new: 2,
};

export type Independence = {
  ok: boolean;
  reason: string;
};

/**
 * Heuristic: same ticket/stack serial; explicit "depends on GH-N" vs a runner blocks.
 * Unsure references fail closed to serial. Judge can refine later.
 */
export function judgeIndependence(input: {
  candidate: Pick<JobRecord, "ticketId" | "detail" | "stackedPrId">;
  running: JobRecord[];
}): Independence {
  const { candidate, running } = input;
  for (const r of running) {
    if (
      candidate.ticketId &&
      r.ticketId &&
      candidate.ticketId === r.ticketId
    ) {
      return { ok: false, reason: `same-ticket:${r.ticketId}` };
    }
    if (candidate.stackedPrId && r.stackedPrId && candidate.stackedPrId === r.stackedPrId) {
      return { ok: false, reason: `same-stack:${r.stackedPrId}` };
    }
    if (!r.ticketId) continue;
    const mentions = candidate.detail.includes(r.ticketId);
    if (
      mentions &&
      /\b(depends\s+on|blocked\s+by|after|requires)\b/i.test(candidate.detail)
    ) {
      return { ok: false, reason: `depends-on:${r.ticketId}` };
    }
  }
  return { ok: true, reason: "independent" };
}

/** Rank queued work: review/promote before new, then Judge priority, then oldest. */
export function rankQueued(jobs: JobRecord[]): JobRecord[] {
  return [...jobs].sort((a, b) => {
    const ka = QUEUE_KIND_RANK[a.queueKind ?? "new"];
    const kb = QUEUE_KIND_RANK[b.queueKind ?? "new"];
    if (ka !== kb) return ka - kb;
    const ra = PRIORITY_RANK[a.priority ?? "P1"];
    const rb = PRIORITY_RANK[b.priority ?? "P1"];
    if (ra !== rb) return ra - rb;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

/**
 * Who keeps a cloud agent seat when several runners claimed at once (race).
 * Priority first, then oldest claim — same bands as pick-next.
 */
export function rankRunningForSeats(jobs: JobRecord[]): JobRecord[] {
  return [...jobs].sort((a, b) => {
    const ra = PRIORITY_RANK[a.priority ?? "P1"];
    const rb = PRIORITY_RANK[b.priority ?? "P1"];
    if (ra !== rb) return ra - rb;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

/** After a speculative running claim, true if this ticket is among the top maxSeats. */
export function holdsCloudAgentSeat(input: {
  jobs: JobRecord[];
  ticketId: string;
  maxSeats: number;
}): boolean {
  const running = listActiveRunning(input.jobs);
  if (!running.some((j) => j.ticketId === input.ticketId)) return false;
  if (running.length <= input.maxSeats) return true;
  return rankRunningForSeats(running)
    .slice(0, input.maxSeats)
    .some((j) => j.ticketId === input.ticketId);
}

/**
 * Next queued ticket that still has a repo, is fresh, and is independent of runners.
 * Optional `now` is for stale checks — tests inject a clock so they never depend on wall time.
 */
export function pickNextQueued(input: {
  jobs: JobRecord[];
  running?: JobRecord[];
  now?: number;
}): JobRecord | undefined {
  const now = input.now ?? Date.now();
  const running = input.running ?? listActiveRunning(input.jobs, now);
  const queued = rankQueued(
    [...latestByTicketId(input.jobs).values()].filter(
      (job) => job.status === "queued" && job.repoUrl && !isStaleJob(job, now),
    ),
  );
  for (const job of queued) {
    const indep = judgeIndependence({ candidate: job, running });
    if (indep.ok) return job;
  }
  // Fallback: oldest independent-or-not only if nothing ranked (should be empty).
  return undefined;
}
