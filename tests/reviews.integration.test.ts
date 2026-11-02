/**
 * Reviews layer — Jev gates protect the coder (noise / paused / needs_you).
 */
import { describe, expect, it } from "vitest";
import { findJobByPrUrl, latestJobByPrUrl } from "../src/jobState.ts";
import { processReview } from "../src/processReview.ts";
import type { CoderPort, JobRecord } from "../src/ports.ts";
import type { PrMergeState } from "../src/githubPrMerge.ts";
import {
  fakeCoder,
  jevWithNotify,
  memoryStub,
  notifierStub,
  scriptedJev,
  withIsolatedData,
} from "./helpers.ts";

const PR = "https://github.com/a/b/pull/7";

function openMerge(): PrMergeState {
  return {
    prUrl: PR,
    number: 7,
    state: "open",
    draft: false,
    merged: false,
    title: "x",
    mergeable: true,
    mergeableState: "clean",
    headSha: "h".repeat(40),
    baseSha: "b".repeat(40),
    baseRef: "main",
    conflicting: false,
  };
}

function countingCoder() {
  let followUps = 0;
  const coder: CoderPort = {
    ...fakeCoder(),
    async followUp() {
      followUps += 1;
      return { pushed: true as const };
    },
  };
  return { coder, followUps: () => followUps };
}

describe("findJobByPrUrl / latestJobByPrUrl", () => {
  it("hides paused and closed PRs from watchable lookup", () => {
    const jobs: JobRecord[] = [
      {
        eventId: "1",
        status: "pr_opened",
        detail: PR,
        createdAt: "2026-01-01T00:00:00.000Z",
        repoUrl: "https://github.com/a/b.git",
        branch: "agent/7",
        agentId: "bc-7",
      },
      {
        eventId: "2",
        status: "pr_paused",
        detail: PR,
        createdAt: "2026-01-01T01:00:00.000Z",
        repoUrl: "https://github.com/a/b.git",
        branch: "agent/7",
      },
    ];
    expect(latestJobByPrUrl({ jobs, prUrl: PR })?.status).toBe("pr_paused");
    expect(findJobByPrUrl({ jobs, prUrl: PR })).toBeUndefined();
  });
});

describe("processReview", () => {
  it("does not call the coder on noise", async () => {
    await withIsolatedData(async () => {
      const { coder, followUps } = countingCoder();
      const result = await processReview({
        comment: "lgtm thanks",
        commentId: "issue:1",
        prUrl: PR,
        repoUrl: "https://github.com/a/b.git",
        branch: "agent/7",
        jev: jevWithNotify(scriptedJev(), () => "silent"),
        coder,
        memory: memoryStub(),
        notifier: notifierStub(),
        getMergeState: async () => openMerge(),
      });
      expect(result.status).toBe("ignored_noise");
      expect(followUps()).toBe(0);
    });
  });

  it("asks the human on needs_you without calling the coder", async () => {
    await withIsolatedData(async () => {
      const { coder, followUps } = countingCoder();
      const notifier = notifierStub();
      const memory = memoryStub();
      await memory.saveJob({
        eventId: "prior",
        status: "pr_opened",
        detail: PR,
        createdAt: "2026-01-01T00:00:00.000Z",
        ticketId: "GH-2",
        repoUrl: "https://github.com/a/b.git",
        branch: "agent/7",
        agentId: "bc-7",
      });
      const result = await processReview({
        comment: "Which color should we use?",
        commentId: "issue:2",
        prUrl: PR,
        repoUrl: "https://github.com/a/b.git",
        branch: "agent/7",
        jev: jevWithNotify(scriptedJev(), () => "now"),
        coder,
        memory,
        notifier,
        getMergeState: async () => openMerge(),
      });
      expect(result.status).toBe("needs_you");
      expect(followUps()).toBe(0);
      expect(notifier.titles).toContain("I need a decision from you");
      const latest = (await memory.listJobs()).at(-1);
      expect(latest?.status).toBe("needs_you");
      expect(latest?.ticketId).toBe("GH-2");
      expect(latest?.agentId).toBe("bc-7");
    });
  });

  it("calls followUp only for actionable reviews on open PRs", async () => {
    await withIsolatedData(async () => {
      const { coder, followUps } = countingCoder();
      const memory = memoryStub();
      await memory.saveJob({
        eventId: "1",
        status: "pr_opened",
        detail: PR,
        createdAt: "2026-01-01T00:00:00.000Z",
        repoUrl: "https://github.com/a/b.git",
        branch: "agent/7",
        agentId: "bc-7",
      });

      const result = await processReview({
        comment: "Please rename the button label",
        commentId: "issue:3",
        prUrl: PR,
        repoUrl: "https://github.com/a/b.git",
        branch: "agent/7",
        jev: jevWithNotify(scriptedJev(), () => "silent"),
        coder,
        memory,
        notifier: notifierStub(),
        getMergeState: async () => openMerge(),
      });
      expect(result.status).toBe("followed_up");
      expect(followUps()).toBe(1);
    });
  });

  it("skips coder when memory says pr_paused", async () => {
    await withIsolatedData(async () => {
      const { coder, followUps } = countingCoder();
      const memory = memoryStub();
      await memory.saveJob({
        eventId: "1",
        status: "pr_paused",
        detail: PR,
        createdAt: "2026-01-01T00:00:00.000Z",
        repoUrl: "https://github.com/a/b.git",
        branch: "agent/7",
      });

      const result = await processReview({
        comment: "Please rename the button label",
        commentId: "issue:4",
        prUrl: PR,
        repoUrl: "https://github.com/a/b.git",
        branch: "agent/7",
        jev: scriptedJev(),
        coder,
        memory,
        notifier: notifierStub(),
        getMergeState: async () => openMerge(),
      });
      expect(result.status).toBe("skipped_pr_paused");
      expect(followUps()).toBe(0);
    });
  });

  it("does not treat GitHub auth failure as a closed PR", async () => {
    await withIsolatedData(async () => {
      const { coder, followUps } = countingCoder();
      const memory = memoryStub();
      await memory.saveJob({
        eventId: "1",
        status: "pr_opened",
        detail: PR,
        createdAt: "2026-01-01T00:00:00.000Z",
        repoUrl: "https://github.com/a/b.git",
        branch: "agent/7",
        agentId: "bc-7",
      });

      const result = await processReview({
        comment: "Please rename the button label",
        commentId: "issue:5",
        prUrl: PR,
        repoUrl: "https://github.com/a/b.git",
        branch: "agent/7",
        jev: jevWithNotify(scriptedJev(), () => "silent"),
        coder,
        memory,
        notifier: notifierStub(),
        getMergeState: async () => {
          throw new Error(
            "No GitHub auth: run `gh auth login` or set GITHUB_TOKEN",
          );
        },
      });
      expect(result.status).toBe("skipped_github_unavailable");
      expect(followUps()).toBe(0);
      expect(
        (await memory.listJobs()).find((j) => j.status === "pr_closed"),
      ).toBeUndefined();
      expect(latestJobByPrUrl({ jobs: await memory.listJobs(), prUrl: PR })?.status).toBe(
        "pr_opened",
      );
    });
  });
});
