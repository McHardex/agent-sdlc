/**
 * File-backed MemoryPort so ticketId dedupe survives process restarts.
 * Append-only JSON array under `.data/` (gitignored).
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { JobRecord, MemoryPort } from "./ports.ts";

const filePath = path.join(process.cwd(), ".data", "jobs.json");

async function load(): Promise<JobRecord[]> {
  try {
    const raw = await readFile(filePath, "utf8");
    return JSON.parse(raw) as JobRecord[];
  } catch {
    return [];
  }
}

async function saveAll(jobs: JobRecord[]) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(jobs, null, 2));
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
