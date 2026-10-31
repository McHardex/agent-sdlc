/**
 * Stuck `running` / ancient `queued` rows used to block the whole coder forever.
 * Append an `abandoned` row so latestByTicketId moves on — memory stays append-only.
 */
import type { JobRecord, MemoryPort } from "./ports.ts";
import {
  ageMs,
  isStaleJob,
  latestByTicketId,
  STALE_QUEUED_MS,
  STALE_RUNNING_MS,
} from "./jobState.ts";
import { log } from "./log.ts";

export { ageMs, isStaleJob, STALE_QUEUED_MS, STALE_RUNNING_MS };

/**
 * Append `abandoned` for every stale latest running/queued ticket.
 * Safe to call every intake tick — only writes when something is actually stale.
 */
export async function clearStaleJobs({
  memory,
  now = Date.now(),
}: {
  memory: MemoryPort;
  now?: number;
}): Promise<JobRecord[]> {
  const latest = latestByTicketId(await memory.listJobs());
  const cleared: JobRecord[] = [];

  for (const job of latest.values()) {
    if (!job.ticketId || !isStaleJob(job, now)) continue;

    const ageMinutes = Math.round(ageMs(job, now) / 60_000);
    const ttlMinutes = Math.round(
      (job.status === "queued" ? STALE_QUEUED_MS : STALE_RUNNING_MS) / 60_000,
    );
    const row: JobRecord = {
      eventId: `stale-clear-${job.ticketId}-${now}`,
      status: "abandoned",
      detail: `auto-cleared stale ${job.status} after ${ageMinutes}m (ttl ${ttlMinutes}m)`,
      createdAt: new Date(now).toISOString(),
      ticketId: job.ticketId,
      ...(job.repoUrl ? { repoUrl: job.repoUrl } : {}),
      ...(job.designFileKey ? { designFileKey: job.designFileKey } : {}),
      ...(job.designNodeId ? { designNodeId: job.designNodeId } : {}),
    };
    await memory.saveJob(row);
    cleared.push(row);
    log.warn("memory", "Cleared stuck work so we can try again", {
      ticket: job.ticketId,
      was: job.status,
      ageMinutes,
      limitMinutes: ttlMinutes,
    });
  }

  if (cleared.length === 0) {
    log.debug("memory", "No stuck jobs to clear");
  } else {
    log.info("memory", "Freed stuck jobs", { count: cleared.length });
  }

  return cleared;
}
