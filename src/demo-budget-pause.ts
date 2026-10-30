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

let coderCalled = false;
const coder: CoderPort = {
  async startTask({ task }) {
    coderCalled = true;
    return fakeStartTaskResult({ task });
  },
  async followUp() {
    return { pushed: true as const };
  },
};

const result = await runJob({
  eventId: `budget-pause-${Date.now()}`,
  ticketId: `BUDGET-PAUSE-${Date.now()}`,
  text: "should not code",
  repoUrl: "https://github.com/housinganywhere/agent-sdlc-sandbox.git",
  dailySpendUsd: 5,
  dailyCapUsd: 5,
  monthlySpendUsd: 0,
  monthlyCapUsd: 100,
  classifier,
  coder,
  memory,
  notifier,
  ci: permissiveCi,
});

console.log("result", result);
console.log("coderCalled", coderCalled);
