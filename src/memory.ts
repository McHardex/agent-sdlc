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
import { prUrlFromJobRow } from "./jobArchive.ts";
import {
  POST_PR_AUTO_EVENT_PREFIX,
  POST_PR_WAIVE_PREFIX,
} from "./postPrAutomatedCap.ts";
import { recordJournal, stageForJobStatus } from "./journal.ts";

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

function isPostPrAutoRow(job: JobRecord): boolean {
  return job.eventId.startsWith(POST_PR_AUTO_EVENT_PREFIX);
}

function isPostPrWaiveRow(job: JobRecord): boolean {
  return job.eventId.startsWith(POST_PR_WAIVE_PREFIX);
}

/**
 * Collapse history to one enriched row per ticketId (+ orphans without ticketId).
 * Keeps post-pr automated follow-up counter rows. Drops other ignored_duplicate.
 * Backfills agentId/branch/repoUrl from prior rows.
 */
export function compactJobRecords(jobs: JobRecord[]): JobRecord[] {
  const autoRows = jobs.filter((j) => isPostPrAutoRow(j) || isPostPrWaiveRow(j));
  const useful = jobs.filter(
    (j) =>
      j.status !== "ignored_duplicate" &&
      !isPostPrAutoRow(j) &&
      !isPostPrWaiveRow(j),
  );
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
      if (!enriched.prUrl) {
        const pr =
          row.prUrl?.trim() || prUrlFromJobRow(row);
        if (pr) enriched.prUrl = pr;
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
  compacted.push(...autoRows);

  return compacted.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export type ArchivedCoderHint = {
  agentId?: string;
  agentUrl?: string;
  branch?: string;
  prUrl?: string;
};

/** Pull Cloud Agent binding from the newest archived row for a ticket. */
export function harvestArchivedCoderHint(
  jobs: JobRecord[],
  ticketId: string,
): ArchivedCoderHint {
  const archived = jobs
    .filter((j) => j.ticketId === ticketId && j.status === "archived")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const row of archived) {
    if (!row.agentId) continue;
    const fromRow = prUrlFromJobRow(row);
    return {
      agentId: row.agentId,
      ...(row.agentUrl ? { agentUrl: row.agentUrl } : {}),
      ...(row.branch ? { branch: row.branch } : {}),
      ...(fromRow ? { prUrl: fromRow } : {}),
    };
  }
  return {};
}

/**
 * One ticket → one current life: drop archived rows when a live job is saved.
 */
export function dropSupersededArchived(
  jobs: JobRecord[],
  ticketId: string,
): JobRecord[] {
  return jobs.filter(
    (j) => !(j.ticketId === ticketId && j.status === "archived"),
  );
}

export const memory: MemoryPort = {
  async saveJob(job) {
    const agentUrl = resolveCloudAgentUrl(job);
    let normalized: JobRecord = agentUrl
      ? { ...job, agentUrl }
      : job;
    let jobs = await load();
    // Reactivation: carry Cloud Agent binding off the archived row, then drop it.
    if (
      normalized.ticketId &&
      normalized.status !== "archived" &&
      normalized.status !== "ignored_duplicate" &&
      !isPostPrAutoRow(normalized)
    ) {
      const hint = harvestArchivedCoderHint(jobs, normalized.ticketId);
      const carry: Partial<JobRecord> = {};
      if (hint.agentId && !normalized.agentId) carry.agentId = hint.agentId;
      if (hint.agentUrl && !normalized.agentUrl) carry.agentUrl = hint.agentUrl;
      if (hint.branch && !normalized.branch) carry.branch = hint.branch;
      if (hint.prUrl && !normalized.prUrl) carry.prUrl = hint.prUrl;
      if (Object.keys(carry).length > 0) {
        normalized = { ...normalized, ...carry };
      }
      jobs.push(normalized);
      jobs = dropSupersededArchived(jobs, normalized.ticketId);
    } else {
      jobs.push(normalized);
    }
    await saveAll(jobs);
    const stage = stageForJobStatus(normalized.status);
    await recordJournal({
      kind: "job_status",
      at: normalized.createdAt,
      ...(normalized.ticketId ? { ticketId: normalized.ticketId } : {}),
      ...(stage ? { stage } : {}),
      fields: {
        status: normalized.status,
        ...(normalized.modelId ? { modelId: normalized.modelId } : {}),
        ...(normalized.agentId ? { agentId: normalized.agentId } : {}),
      },
    });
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
