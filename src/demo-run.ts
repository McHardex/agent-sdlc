import type { CoderPort, ClassifierPort } from "./ports.ts";
import { runJob } from "./runJob.ts";
import { permissiveCi } from "./ci.ts";
import { memory } from "./memory.ts";
import { notifier } from "./notifier.ts";
import { sendMorningBriefing } from "./briefing.ts";
import { fakeStartTaskResult } from "./demoHelpers.ts";

const coder: CoderPort = {
  async startTask({ task }) {
    return fakeStartTaskResult({ task });
  },
  async followUp() {
    return { pushed: true as const };
  },
};

const ready: ClassifierPort = {
  async classify() {
    return { label: "ready_to_code", priority: "P1", confidence: 0.9 };
  },
};

const needsYou: ClassifierPort = {
  async classify() {
    return { label: "needs_you", priority: "P0", confidence: 0.8 };
  },
};

const base = {
  text: "Change the homepage title to Hello",
  repoUrl: "https://github.com/example/test",
  dailyCapUsd: 5,
  monthlySpendUsd: 0,
  monthlyCapUsd: 100,
  coder,
};

const first = await runJob({
  eventId: "evt-ready",
  dailySpendUsd: 0,
  classifier: ready,
  memory,
  notifier,
  ci: permissiveCi,
  ...base,
});

const overBudget = await runJob({
  eventId: "evt-budget",
  dailySpendUsd: 5,
  classifier: ready,
  memory,
  notifier,
  ci: permissiveCi,
  ...base,
});

const ask = await runJob({
  eventId: "evt-ask",
  dailySpendUsd: 0,
  classifier: needsYou,
  memory,
  notifier,
  ci: permissiveCi,
  ...base,
});

console.log("first", first);
console.log("overBudget", overBudget);
console.log("ask", ask);
console.log("jobs", await memory.listJobs());

await sendMorningBriefing({ memory, notifier });
