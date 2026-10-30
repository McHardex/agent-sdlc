import "dotenv/config";
import { runJob } from "./runJob.ts";
import { permissiveCi } from "./ci.ts";
import { memory } from "./memory.ts";
import { notifier } from "./notifier.ts";
import { coder } from "./coder.ts";
import type { ClassifierPort } from "./ports.ts";

const classifier: ClassifierPort = {
  async classify() {
    return { label: "ready_to_code", priority: "P1", confidence: 0.9 };
  },
};

const result = await runJob({
  eventId: `evt-real-${Date.now()}`,
  text: "Change the homepage title to Hello from agent",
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
});

console.log("result", result);
