/**
 * File-backed MemoryPort — per-workspace append-only job log with compaction.
 */
import { readFile } from "node:fs/promises";
import type { JobRecord, MemoryPort } from "./ports.ts";
import { resolveCloudAgentUrl } from "./cloudAgentUrl.ts";
import { getActive, workspaceJobsPath } from "./workspace.ts";
import { latestByTicketId } from "./jobState.ts";
import { isENOENT } from "./fsErrors.ts";
import { writeJsonAtomic } from "./jsonFile.ts";
import { log } from "./log.ts";

async function jobsFile(): Promise<string> {
  const { workspaceId } = await getActive();
  return workspaceJobsPath(workspaceId);
}

async function load(): Promise<JobRecord[]> {
  const file = await jobsFile();
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (err) {
    if (isENOENT(err)) return [];
    log.error("memory", "Cannot read jobs.json", {
      file,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
  try {
    return JSON.parse(raw) as JobRecord[];
  } catch (err) {
    log.error("memory", "Corrupt jobs.json — refusing silent empty list", {
      file,
      error: err instanceof Error ? err.message : String(err),
    });
    throw new Error(`Corrupt jobs log: ${file}`);
  }
}

async function saveAll(jobs: JobRecord[]) {
  await writeJsonAtomic(await jobsFile(), jobs);
}

/**
 * Collapse history to one enriched row per ticketId (+ orphans without ticketId).
 * Drops ignored_duplicate rows. Backfills agentId/branch/repoUrl from prior rows.
 */
export function compactJobRecords(jobs: JobRecord[]): JobRecord[] {
  const useful = jobs.filter((j) => j.status !== "ignored_duplicate");
  const withTicket = useful.filter((j) => j.ticketId);
  const orphans = useful.filter((j) => !j.ticketId);

  const latest = latestByTicketId(withTicket);
  const compacted: JobRecord[] = [];

  for (const [ticketId, head] of latest) {
    const history = withTicket
      .filter((j) => j.ticketId === ticketId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const enriched: JobRecord = { ...head };
    for (let i = history.length - 1; i >= 0; i--) {
      const row = history[i]!;
      if (!enriched.agentId && row.agentId) enriched.agentId = row.agentId;
      if (!enriched.branch && row.branch) enriched.branch = row.branch;
      if (!enriched.repoUrl && row.repoUrl) enriched.repoUrl = row.repoUrl;
      if (!enriched.agentUrl && row.agentUrl) enriched.agentUrl = row.agentUrl;
      if (!enriched.activeRunId && row.activeRunId) {
        enriched.activeRunId = row.activeRunId;
      }
      if (!enriched.modelId && row.modelId) enriched.modelId = row.modelId;
      if (!enriched.summary && row.summary) enriched.summary = row.summary;
      if (!enriched.blurb && row.blurb) enriched.blurb = row.blurb;
      if (!enriched.priority && row.priority) enriched.priority = row.priority;
      if (!enriched.stackedPrId && row.stackedPrId) enriched.stackedPrId = row.stackedPrId;
      if (enriched.stackedPrLayer == null && row.stackedPrLayer != null) {
        enriched.stackedPrLayer = row.stackedPrLayer;
      }
      // Recover a summary from earlier task text before detail became a PR URL.
      if (
        !enriched.summary &&
        (row.status === "running" ||
          row.status === "queued" ||
          row.status === "needs_you") &&
        row.detail.trim() &&
        !/^https?:\/\//i.test(row.detail.trim())
      ) {
        enriched.summary = row.detail.replace(/\s+/g, " ").trim().slice(0, 90);
      }
      if (
        !enriched.blurb &&
        (row.status === "running" ||
          row.status === "queued" ||
          row.status === "needs_you") &&
        row.detail.trim() &&
        !/^https?:\/\//i.test(row.detail.trim())
      ) {
        enriched.blurb = row.detail.replace(/\s+/g, " ").trim().slice(0, 220);
      }
    }
    const agentUrl = resolveCloudAgentUrl(enriched);
    if (agentUrl) enriched.agentUrl = agentUrl;
    compacted.push(enriched);
  }

  // Orphans: keep latest row per detail (usually a PR URL).
  const orphanLatest = new Map<string, JobRecord>();
  for (const job of orphans) {
    const key = job.detail || job.eventId;
    const prev = orphanLatest.get(key);
    if (!prev || prev.createdAt <= job.createdAt) orphanLatest.set(key, job);
  }
  compacted.push(...orphanLatest.values());

  return compacted.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export const memory: MemoryPort = {
  async saveJob(job) {
    const agentUrl = resolveCloudAgentUrl(job);
    const normalized: JobRecord = agentUrl
      ? { ...job, agentUrl }
      : job;
    const jobs = await load();
    jobs.push(normalized);
    await saveAll(jobs);
  },
  async listJobs() {
    return load();
  },
  async replaceJobs(jobs) {
    await saveAll(jobs);
  },
};

/** Compact the active workspace job log in place. */
export async function compactMemory(
  port: MemoryPort = memory,
): Promise<{ before: number; after: number }> {
  const beforeJobs = await port.listJobs();
  const afterJobs = compactJobRecords(beforeJobs);
  if (afterJobs.length < beforeJobs.length) {
    await port.replaceJobs(afterJobs);
    log.info("memory", "Compacted job log", {
      before: beforeJobs.length,
      after: afterJobs.length,
    });
  }
  return { before: beforeJobs.length, after: afterJobs.length };
}
