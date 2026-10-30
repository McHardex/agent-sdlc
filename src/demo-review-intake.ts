/**
 * Hermetic proof: new PR comments become worker/review.received; seen ids skipped.
 */
import { pollAndSendReviews } from "./reviewIntake.ts";
import type { JobRecord, MemoryPort } from "./ports.ts";
import type { GithubPrComment } from "./githubReviews.ts";

const jobs: JobRecord[] = [
  {
    eventId: "e1",
    status: "pr_opened",
    detail: "https://github.com/housinganywhere/agent-sdlc-sandbox/pull/9",
    createdAt: "2026-10-30T20:00:00.000Z",
    ticketId: "GH-9",
    repoUrl: "https://github.com/housinganywhere/agent-sdlc-sandbox.git",
    branch: "agent/demo",
  },
];

const memory: MemoryPort = {
  async saveJob() {},
  async listJobs() {
    return jobs;
  },
};

const comments: GithubPrComment[] = [
  {
    id: 100,
    body: "Please rename the title.",
    user: "alice",
    createdAt: "2026-10-30T21:00:00.000Z",
    kind: "issue",
  },
  {
    id: 101,
    body: "Opened a PR for review:\nhttps://example/pull/9",
    user: "bot",
    createdAt: "2026-10-30T20:01:00.000Z",
    kind: "issue",
  },
];

const seen = new Set<string>();
const sent: unknown[] = [];

const first = await pollAndSendReviews({
  memory,
  listComments: async () => comments,
  listSeen: async () => seen,
  markSeen: async (ids) => {
    for (const id of ids) seen.add(id);
  },
  send: async (events) => {
    sent.push(events);
    return { ids: ["evt-1"] };
  },
});

const second = await pollAndSendReviews({
  memory,
  listComments: async () => comments,
  listSeen: async () => seen,
  markSeen: async (ids) => {
    for (const id of ids) seen.add(id);
  },
  send: async (events) => {
    sent.push(events);
    return { ids: ["evt-2"] };
  },
});

console.log("first", first);
console.log("second", second);
console.log("sent batches", sent.length);

const batch = sent[0] as Array<{ data: { comment: string; branch: string } }>;
const ok =
  first.count === 1 &&
  first.picked[0]?.ticketId === "GH-9" &&
  batch[0]?.data.comment === "Please rename the title." &&
  batch[0]?.data.branch === "agent/demo" &&
  second.count === 0 &&
  sent.length === 1;

if (!ok) {
  console.error("FAIL");
  process.exit(1);
}
console.log("PASS");
