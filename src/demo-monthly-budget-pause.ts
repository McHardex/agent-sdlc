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
  eventId: `month-pause-${Date.now()}`,
  ticketId: `MONTH-PAUSE-${Date.now()}`,
  text: "should not code — monthly cap",
  repoUrl: "https://github.com/housinganywhere/agent-sdlc-sandbox.git",
  dailySpendUsd: 0,
  dailyCapUsd: 5,
  monthlySpendUsd: 100,
  monthlyCapUsd: 100,
  classifier,
  coder,
  memory,
  notifier,
  ci: permissiveCi,
});

console.log("result", result);
console.log("coderCalled", coderCalled);
