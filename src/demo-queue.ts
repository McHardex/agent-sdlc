import type { CoderPort, ClassifierPort, JobRecord, MemoryPort } from "./ports.ts";
import { runJob } from "./runJob.ts";
import { permissiveCi } from "./ci.ts";
import { notifier } from "./notifier.ts";
import { findActiveRunning } from "./jobState.ts";
import { fakeStartTaskResult } from "./demoHelpers.ts";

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

let coderCalls = 0;
const coder: CoderPort = {
  async startTask({ task }) {
    coderCalls += 1;
    return fakeStartTaskResult({ task });
  },
  async followUp() {
    return { pushed: true as const };
  },
};

const stamp = Date.now();
const repoUrl = "https://github.com/housinganywhere/agent-sdlc-sandbox.git";

await memory.saveJob({
  eventId: `busy-${stamp}`,
  status: "running",
  detail: "already coding",
  createdAt: new Date().toISOString(),
  ticketId: `BUSY-${stamp}`,
  repoUrl,
});

const queued = await runJob({
  eventId: `queue-${stamp}`,
  ticketId: `QUEUE-${stamp}`,
  text: "second ticket should wait",
  repoUrl,
  dailySpendUsd: 0,
  dailyCapUsd: 5,
  monthlySpendUsd: 0,
  monthlyCapUsd: 100,
  classifier,
  coder,
  memory,
  notifier,
  ci: permissiveCi,
});

console.log("active", findActiveRunning(await memory.listJobs())?.ticketId);
console.log("queued", queued);
console.log("coderCalls", coderCalls);
