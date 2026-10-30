import type { CoderPort, ClassifierPort } from "./ports.ts";
import { runJob } from "./runJob.ts";
import { permissiveCi } from "./ci.ts";
import { memory } from "./memory.ts";
import { notifier } from "./notifier.ts";
import { fakeStartTaskResult } from "./demoHelpers.ts";

const classifier: ClassifierPort = {
  async classify() {
    return { label: "ready_to_code", priority: "P1", confidence: 0.9 };
  },
};

function makeCoder(failuresBeforeSuccess: number): CoderPort {
  let calls = 0;
  return {
    async startTask({ task }) {
      calls += 1;
      if (calls <= failuresBeforeSuccess) {
        throw new Error(`simulated failure #${calls}`);
      }
      return fakeStartTaskResult({ task });
    },
    async followUp() {
      return { pushed: true as const };
    },
  };
}

const base = {
  text: "retry demo",
  repoUrl: "https://github.com/housinganywhere/agent-sdlc-sandbox.git",
  dailySpendUsd: 0,
  dailyCapUsd: 5,
  monthlySpendUsd: 0,
  monthlyCapUsd: 100,
  classifier,
  memory,
  notifier,
  ci: permissiveCi,
};

const recovers = await runJob({
  eventId: "retry-ok",
  ticketId: `RETRY-OK-${Date.now()}`,
  coder: makeCoder(2),
  ...base,
});

const exhausted = await runJob({
  eventId: "retry-fail",
  ticketId: `RETRY-FAIL-${Date.now()}`,
  coder: makeCoder(99),
  ...base,
});

console.log("recovers", recovers);
console.log("exhausted", exhausted);
