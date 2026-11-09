/**
 * Lazy-upgrade remembered job ticketIds from GH-N → owner/repo#N when repoUrl is known.
 */
import type { MemoryPort } from "./ports.ts";
import { canonicalizeGithubTicketId } from "./githubTicketId.ts";
import { log } from "./log.ts";

export async function canonicalizeRememberedGithubTicketIds(input: {
  memory: MemoryPort;
}): Promise<number> {
  const jobs = await input.memory.listJobs();
  let updated = 0;
  const nextJobs = jobs.map((job) => {
    if (!job.ticketId) return job;
    const next = canonicalizeGithubTicketId(job.ticketId, job.repoUrl);
    if (next === job.ticketId) return job;
    updated += 1;
    return { ...job, ticketId: next };
  });
  if (updated > 0) {
    await input.memory.replaceJobs(nextJobs);
    log.info("memory", "Canonicalized GitHub ticket ids on remembered jobs", {
      updated,
    });
  }
  return updated;
}
