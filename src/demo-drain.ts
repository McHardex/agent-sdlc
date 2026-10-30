import type { CoderPort, ClassifierPort, JobRecord, MemoryPort } from "./ports.ts";
import { runJob } from "./runJob.ts";
import { permissiveCi } from "./ci.ts";
import { notifier } from "./notifier.ts";
import { findOldestQueued, latestByTicketId } from "./jobState.ts";
import { fakeStartTaskResult } from "./demoHelpers.ts";

/** Isolated memory so leftover `.data/jobs.json` rows cannot block the proof. */
const rows: JobRecord[] = [];
const memory: MemoryPort = {
  async saveJob(job) {
    rows.push(job);
  },
  async listJobs() {
    return [...rows];
  },
};

const classifier: ClassifierPort = {
  async classify() {
    return { label: "ready_to_code", priority: "P1", confidence: 0.9 };
  },
};

const coded: string[] = [];
const coder: CoderPort = {
  async startTask({ task }) {
    coded.push(task);
    return fakeStartTaskResult({ task, prNumber: coded.length });
  },
  async followUp() {
    return { pushed: true as const };
  },
};

const stamp = Date.now();
const repoUrl = "https://github.com/housinganywhere/agent-sdlc-sandbox.git";
const caps = {
  dailySpendUsd: 0,
  dailyCapUsd: 5,
  monthlySpendUsd: 0,
  monthlyCapUsd: 100,
  classifier,
  coder,
  memory,
  notifier,
  ci: permissiveCi,
  repoUrl,
};

await memory.saveJob({
  eventId: `a-run-${stamp}`,
  status: "running",
  detail: "ticket A coding",
  createdAt: new Date().toISOString(),
  ticketId: `A-${stamp}`,
  repoUrl,
});

const queued = await runJob({
  eventId: `b-${stamp}`,
  ticketId: `B-${stamp}`,
  text: "ticket B queued work",
  ...caps,
});

await memory.saveJob({
  eventId: `a-done-${stamp}`,
  status: "pr_opened",
  detail: "https://github.com/example/test/pull/0",
  createdAt: new Date().toISOString(),
  ticketId: `A-${stamp}`,
  repoUrl,
});

const opener = await runJob({
  eventId: `e-${stamp}`,
  ticketId: `E-${stamp}`,
  text: "ticket E opener",
  ...caps,
});

const jobs = await memory.listJobs();
const latest = latestByTicketId(jobs);

console.log("queued result", queued);
console.log("opener result", opener);
console.log("coded tasks", coded);
console.log("B latest", latest.get(`B-${stamp}`)?.status);
console.log("still queued?", findOldestQueued(jobs)?.ticketId ?? null);
