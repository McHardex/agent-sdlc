import type { JobRecord } from "../ports.ts";
import { listActiveRunning } from "../jobState.ts";
import { pickNextQueued } from "../scheduler.ts";
import { withCloudAgentSeatLock } from "../cloudAgentSeatLock.ts";
import { getEffectiveSettings } from "../workspace.ts";
import { log } from "../log.ts";
import type { RunJobInput } from "./types.ts";

type RunJobFn = (input: RunJobInput) => Promise<{ status: string; detail: string }>;

/**
 * After a cloud agent seat frees, fill free seats from the priority queue (in parallel).
 * Selection + speculative claims run under the seat lock so concurrent finishers
 * cannot each start the same queued tickets and blow past maxCloudAgentSeats.
 */
export async function drainNextQueued(
  input: RunJobInput,
  runJob: RunJobFn,
): Promise<void> {
  const toStart = await withCloudAgentSeatLock(async () => {
    const maxSeats = (await getEffectiveSettings()).maxCloudAgentSeats;
    const jobs = await input.memory.listJobs();
    const running = listActiveRunning(jobs);
    const free = maxSeats - running.length;
    if (free <= 0) return [];

    const picked: Array<JobRecord & { ticketId: string; repoUrl: string }> = [];
    const simulated = [...running];
    for (let i = 0; i < free; i++) {
      const next = pickNextQueued({ jobs, running: simulated });
      if (!next?.ticketId || !next.repoUrl) break;
      if (picked.some((t) => t.ticketId === next.ticketId)) break;
      picked.push({
        ...next,
        ticketId: next.ticketId,
        repoUrl: next.repoUrl,
      });
      await input.memory.saveJob({
        eventId: `drain-seat-${next.ticketId}-${Date.now()}-${i}`,
        status: "running",
        detail: next.detail,
        createdAt: new Date().toISOString(),
        ticketId: next.ticketId,
        repoUrl: next.repoUrl,
        ...(next.priority ? { priority: next.priority } : {}),
        ...(next.stackedPrId ? { stackedPrId: next.stackedPrId } : {}),
        ...(next.stackedPrLayer != null
          ? { stackedPrLayer: next.stackedPrLayer }
          : {}),
      });
      simulated.push({ ...next, status: "running" });
    }
    return picked;
  });
  if (toStart.length === 0) return;

  const maxSeats = (await getEffectiveSettings()).maxCloudAgentSeats;
  log.info("job", "Filling cloud agent seats from the queue", {
    starting: toStart.map((j) => j.ticketId).join(","),
    free: toStart.length,
    maxSeats,
  });

  await Promise.all(
    toStart.map((next) =>
      runJob({
        ...input,
        eventId: `drain-${next.ticketId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        text: next.detail,
        repoUrl: next.repoUrl,
        ticketId: next.ticketId,
        isDrain: true,
      }),
    ),
  );
}
