/**
 * Hermetic proof: conflicting open PRs become worker/review.received; seen ids skipped.
 */
import { pollAndSendReviews } from "./reviewIntake.ts";
import type { JobRecord, MemoryPort } from "./ports.ts";
import type { PrMergeState } from "./githubPrMerge.ts";

const jobs: JobRecord[] = [
  {
    eventId: "e1",
    status: "pr_opened",
    detail: "https://github.com/McHardex/agent-sdlc/pull/21",
    createdAt: "2026-10-31T16:00:00.000Z",
    ticketId: "GH-20",
    repoUrl: "https://github.com/McHardex/agent-sdlc.git",
    branch: "cursor/demo-conflict",
    agentId: "bc-demo",
  },
];

const memory: MemoryPort = {
  async saveJob() {},
  async listJobs() {
    return jobs;
  },
};

const mergeState: PrMergeState = {
  prUrl: jobs[0].detail,
  number: 21,
  state: "open",
  mergeable: false,
  mergeableState: "dirty",
  headSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  baseSha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  baseRef: "main",
  conflicting: true,
};

const seen = new Set<string>();
const sent: unknown[] = [];

const first = await pollAndSendReviews({
  memory,
  listComments: async () => [],
  getMergeState: async () => mergeState,
  listSeen: async () => seen,
  markSeen: async (ids) => {
    for (const id of ids) seen.add(id);
  },
  send: async (events) => {
    sent.push(events);
    return { ids: ["evt-conflict-1"] };
  },
});

const second = await pollAndSendReviews({
  memory,
  listComments: async () => [],
  getMergeState: async () => mergeState,
  listSeen: async () => seen,
  markSeen: async (ids) => {
    for (const id of ids) seen.add(id);
  },
  send: async (events) => {
    sent.push(events);
    return { ids: ["evt-conflict-2"] };
  },
});

const batch = sent[0] as Array<{ data: { comment: string; commentId: string } }>;
const ok =
  first.count === 1 &&
  first.conflicts === 1 &&
  first.picked[0]?.kind === "conflict" &&
  first.picked[0]?.ticketId === "GH-20" &&
  /merge conflicts/i.test(batch[0]?.data.comment ?? "") &&
  !/\?/.test(batch[0]?.data.comment ?? "") &&
  second.count === 0 &&
  sent.length === 1;

const closedJobs: JobRecord[] = [
  {
    ...jobs[0],
    detail: "https://github.com/McHardex/agent-sdlc/pull/6",
    ticketId: "GH-5",
  },
];
const closedMemory: MemoryPort = {
  async saveJob() {},
  async listJobs() {
    return closedJobs;
  },
};
const closedSent: unknown[] = [];
const closed = await pollAndSendReviews({
  memory: closedMemory,
  listComments: async () => [],
  getMergeState: async () => ({
    ...mergeState,
    prUrl: closedJobs[0].detail,
    number: 6,
    state: "closed",
    conflicting: false,
  }),
  listSeen: async () => new Set(),
  markSeen: async () => {},
  send: async (events) => {
    closedSent.push(events);
    return { ids: ["should-not-send"] };
  },
});

console.log({ first, second, sentBatches: sent.length, closed });
const closedOk = closed.count === 0 && closedSent.length === 0;
if (!ok || !closedOk) {
  console.error("FAIL");
  process.exit(1);
}
console.log("PASS");
