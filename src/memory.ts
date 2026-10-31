/**
 * File-backed MemoryPort so ticketId dedupe survives process restarts.
 * Append-only JSON array under the active workspace (`.data/workspaces/<id>/`).
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { JobRecord, MemoryPort } from "./ports.ts";
import { getActive, workspaceJobsPath } from "./workspace.ts";

async function jobsFile(): Promise<string> {
  const { workspaceId } = await getActive();
  return workspaceJobsPath(workspaceId);
}

async function load(): Promise<JobRecord[]> {
  try {
    const raw = await readFile(await jobsFile(), "utf8");
    return JSON.parse(raw) as JobRecord[];
  } catch {
    return [];
  }
}

async function saveAll(jobs: JobRecord[]) {
  const file = await jobsFile();
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(jobs, null, 2));
}

export const memory: MemoryPort = {
  async saveJob(job) {
    const jobs = await load();
    jobs.push(job);
    await saveAll(jobs);
  },
  async listJobs() {
    return load();
  },
};
