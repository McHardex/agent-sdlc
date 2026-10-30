import type { CoderPort, ClassifierPort } from "./ports.ts";
import { runJob } from "./runJob.ts";
import { permissiveCi } from "./ci.ts";
import { memory } from "./memory.ts";
import { notifier } from "./notifier.ts";
import { fakeStartTaskResult } from "./demoHelpers.ts";

const coder: CoderPort = {
  async startTask({ task }) {
    return fakeStartTaskResult({ task });
  },
  async followUp() {
    return { pushed: true as const };
  },
};

const classifier: ClassifierPort = {
  async classify() {
    return { label: "ready_to_code", priority: "P1", confidence: 0.9 };
  },
};

const base = {
  text: "SANDBOX-1: Change the homepage title",
  repoUrl: "https://github.com/housinganywhere/agent-sdlc-sandbox.git",
  dailySpendUsd: 0,
  dailyCapUsd: 5,
  monthlySpendUsd: 0,
  monthlyCapUsd: 100,
  classifier,
  coder,
  memory,
  notifier,
  ci: permissiveCi,
  ticketId: "SANDBOX-1",
};

const first = await runJob({ eventId: "evt-a", ...base });
const second = await runJob({ eventId: "evt-b", ...base });

console.log("first", first);
console.log("second", second);
