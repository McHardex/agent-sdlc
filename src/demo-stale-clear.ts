/**
 * Prove a stuck `running` claim auto-abandons after TTL and frees the coder slot.
 */
import type { JobRecord, MemoryPort } from "./ports.ts";
import { findActiveRunning, latestByTicketId } from "./jobState.ts";
import { clearStaleJobs, STALE_RUNNING_MS } from "./staleJobs.ts";

function memoryFrom(rows: JobRecord[]): MemoryPort {
  const jobs = [...rows];
  return {
    async saveJob(job) {
      jobs.push(job);
    },
    async listJobs() {
      return [...jobs];
    },
  };
}

const now = Date.now();
const stuckAt = new Date(now - STALE_RUNNING_MS - 60_000).toISOString();

const memory = memoryFrom([
  {
    eventId: "stuck-1",
    status: "running",
    detail: "implement thing",
    createdAt: stuckAt,
    ticketId: "GH-STALE",
    repoUrl: "https://github.com/example/test.git",
  },
]);

const beforeLatest = latestByTicketId(await memory.listJobs()).get("GH-STALE");
const beforeFreshRunning = findActiveRunning(await memory.listJobs());
const cleared = await clearStaleJobs({ memory, now });
const afterFreshRunning = findActiveRunning(await memory.listJobs());
const afterLatest = latestByTicketId(await memory.listJobs()).get("GH-STALE");

console.log({
  beforeStatus: beforeLatest?.status,
  // Stale running must NOT count as active (queue not blocked).
  beforeFreshRunning: Boolean(beforeFreshRunning),
  cleared: cleared.length,
  afterFreshRunning: Boolean(afterFreshRunning),
  afterStatus: afterLatest?.status,
  afterDetail: afterLatest?.detail,
});

const ok =
  beforeLatest?.status === "running" &&
  !beforeFreshRunning &&
  cleared.length === 1 &&
  !afterFreshRunning &&
  afterLatest?.status === "abandoned";

if (!ok) {
  console.error("FAIL");
  process.exit(1);
}
console.log("PASS");
