/**
 * Prove Jev stand-in: classify + shouldNotify (PR/needs_you → now; noise/budget → silent).
 */
import { createRulesJev } from "./jev.ts";
import type { JobRecord, MemoryPort, NotifierPort } from "./ports.ts";
import { runJob } from "./runJob.ts";
import { permissiveCi } from "./ci.ts";
import { fakeStartTaskResult } from "./demoHelpers.ts";

const jev = createRulesJev();

console.log("classify ask", await jev.classify({ text: "which color?" }));
console.log("classify ready", await jev.classify({ text: "change title" }));
console.log("classify nit", await jev.classify({ text: "nit: typo" }));
console.log("notify pr", await jev.shouldNotify({ outcome: "pr_opened" }));
console.log(
  "notify budget",
  await jev.shouldNotify({ outcome: "paused_budget" }),
);

const notifies: string[] = [];
const notifier: NotifierPort = {
  async notify({ title }) {
    notifies.push(title);
  },
};

const jobs: JobRecord[] = [];
const memory: MemoryPort = {
  async saveJob(job) {
    jobs.push(job);
  },
  async listJobs() {
    return jobs;
  },
};

const quietJev = createRulesJev();
quietJev.shouldNotify = async ({ outcome }) =>
  outcome === "needs_you" ? "now" : "silent";

await runJob({
  eventId: "jev-pr",
  text: "Change the homepage title",
  repoUrl: "https://github.com/example/test",
  dailySpendUsd: 0,
  dailyCapUsd: 5,
  monthlySpendUsd: 0,
  monthlyCapUsd: 100,
  classifier: quietJev,
  jev: quietJev,
  coder: {
    async startTask({ task }) {
      return fakeStartTaskResult({ task });
    },
    async followUp() {
      return { pushed: true as const };
    },
  },
  ci: permissiveCi,
  memory,
  notifier,
  ticketId: "JEV-PR",
});

await runJob({
  eventId: "jev-ask",
  text: "Which color?",
  repoUrl: "https://github.com/example/test",
  dailySpendUsd: 0,
  dailyCapUsd: 5,
  monthlySpendUsd: 0,
  monthlyCapUsd: 100,
  classifier: quietJev,
  jev: quietJev,
  coder: {
    async startTask({ task }) {
      return fakeStartTaskResult({ task });
    },
    async followUp() {
      return { pushed: true as const };
    },
  },
  ci: permissiveCi,
  memory,
  notifier,
  ticketId: "JEV-ASK",
});

console.log("notifies", notifies);

const ok =
  (await jev.shouldNotify({ outcome: "pr_opened" })) === "now" &&
  (await jev.shouldNotify({ outcome: "paused_budget" })) === "silent" &&
  !notifies.includes("PR ready for your review") &&
  notifies.includes("I need a decision from you");

if (!ok) {
  console.error("FAIL");
  process.exit(1);
}
console.log("PASS");
