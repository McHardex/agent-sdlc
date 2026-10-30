import type { CoderPort, ClassifierPort, JobRecord, MemoryPort } from "./ports.ts";
import { runJob } from "./runJob.ts";
import { createScriptedCi } from "./ci.ts";
import { notifier } from "./notifier.ts";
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

function makeCountingCoder() {
  let startCalls = 0;
  let followUpCalls = 0;
  const coder: CoderPort = {
    async startTask({ task }) {
      startCalls += 1;
      return fakeStartTaskResult({ task, prNumber: startCalls });
    },
    async followUp({ comment }) {
      followUpCalls += 1;
      console.log("followUp", comment);
      return { pushed: true as const };
    },
  };
  return {
    coder,
    counts: () => ({ startCalls, followUpCalls }),
  };
}

const base = {
  repoUrl: "https://github.com/housinganywhere/agent-sdlc-sandbox.git",
  dailySpendUsd: 0,
  dailyCapUsd: 5,
  monthlySpendUsd: 0,
  monthlyCapUsd: 100,
  classifier,
  memory,
  notifier,
};

const redThenGreen = makeCountingCoder();
const recovers = await runJob({
  eventId: `ci-ok-${Date.now()}`,
  ticketId: `CI-OK-${Date.now()}`,
  text: "recover after red CI",
  coder: redThenGreen.coder,
  ci: createScriptedCi(["fail", "pass"]),
  ...base,
});

const pendingThenGreen = makeCountingCoder();
const waits = await runJob({
  eventId: `ci-pend-${Date.now()}`,
  ticketId: `CI-PEND-${Date.now()}`,
  text: "wait through pending CI",
  coder: pendingThenGreen.coder,
  ci: createScriptedCi(["pending", "pass"]),
  ...base,
});

const alwaysRed = makeCountingCoder();
const exhausted = await runJob({
  eventId: `ci-fail-${Date.now()}`,
  ticketId: `CI-FAIL-${Date.now()}`,
  text: "always red CI",
  coder: alwaysRed.coder,
  ci: createScriptedCi(["fail", "fail", "fail"]),
  ...base,
});

console.log("recovers", recovers, redThenGreen.counts());
console.log("waits", waits, pendingThenGreen.counts());
console.log("exhausted", exhausted, alwaysRed.counts());
