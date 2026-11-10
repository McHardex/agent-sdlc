/**
 * Reviews layer — Judge gates protect the coder (noise / paused / needs_you).
 */
import { describe, expect, it } from "vitest";
import { findJobByPrUrl, latestJobByPrUrl } from "../src/jobState.ts";
import { POST_PR_AUTO_EVENT_PREFIX } from "../src/postPrAutomatedCap.ts";
import { processReview } from "../src/processReview.ts";
import { MAX_POST_PR_AUTOMATED_FOLLOW_UPS } from "../src/runJob/types.ts";
import type { CloudAgentCoderPort, JobRecord } from "../src/ports.ts";
import type { PrMergeState } from "../src/githubPrMerge.ts";
import {
  fakeCoder,
  judgeWithNotify,
  memoryStub,
  notifierStub,
  scriptedJudge,
  withIsolatedData,
} from "./helpers.ts";

const PR = "https://github.com/a/b/pull/7";

async function emptyReviewCtx() {
  return { title: "", body: "", files: [] as string[], diffExcerpt: "" };
}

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
  const coder: CloudAgentCoderPort = {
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
        judge: judgeWithNotify(scriptedJudge(), () => "silent"),
        coder,
        memory: memoryStub(),
        notifier: notifierStub(),
        getMergeState: async () => openMerge(),
        fetchReviewContext: emptyReviewCtx,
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
        judge: judgeWithNotify(scriptedJudge(), () => "now"),
        coder,
        memory,
        notifier,
        getMergeState: async () => openMerge(),
        fetchReviewContext: emptyReviewCtx,
      });
      expect(result.status).toBe("needs_you");
      expect(followUps()).toBe(0);
      expect(notifier.titles.some((t) => /decision|GH-2/i.test(t))).toBe(true);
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
        commenterUser: "mchardex",
        judge: judgeWithNotify(scriptedJudge(), () => "silent"),
        coder,
        memory,
        notifier: notifierStub(),
        getMergeState: async () => openMerge(),
        fetchReviewContext: async () => ({
          title: "Rename button",
          body: "## Verification\n- ok",
          files: ["src/ui.ts"],
          diffExcerpt: "### src/ui.ts\n-old\n+new",
        }),
      });
      expect(result.status).toBe("followed_up");
      expect(followUps()).toBe(1);
    });
  });

  it("passes ticket/PR/commenter context into Judge classify", async () => {
    await withIsolatedData(async () => {
      const seen: Array<{ text: string; context?: unknown }> = [];
      const base = scriptedJudge();
      const judge = {
        ...judgeWithNotify(base, () => "silent"),
        classify: async (input: {
          text: string;
          context?: unknown;
        }) => {
          seen.push(input);
          return base.classify(input);
        },
      };
      const memory = memoryStub();
      await memory.saveJob({
        eventId: "1",
        status: "pr_opened",
        detail: PR,
        createdAt: "2026-01-01T00:00:00.000Z",
        ticketId: "GH-9",
        summary: "Rename the submit button",
        repoUrl: "https://github.com/a/b.git",
        branch: "agent/7",
        agentId: "bc-7",
      });

      await processReview({
        comment: "Please rename the button label",
        commentId: "issue:ctx",
        prUrl: PR,
        repoUrl: "https://github.com/a/b.git",
        branch: "agent/7",
        commenterUser: "cursor[bot]", judge,
        coder: countingCoder().coder,
        memory,
        notifier: notifierStub(),
        getMergeState: async () => openMerge(),
        fetchReviewContext: async () => ({
          title: "t",
          body: "b",
          files: ["src/ui.ts"],
          diffExcerpt: "diff here",
        }),
      });

      expect(seen).toHaveLength(1);
      const ctx = seen[0]!.context as {
        ticketId?: string;
        ticketGoal?: string;
        prUrl?: string;
        commenter?: string;
        commenterLogin?: string;
        changedFiles?: string[];
        diffSummary?: string;
      };
      expect(ctx.ticketId).toBe("GH-9");
      expect(ctx.ticketGoal).toMatch(/Rename the submit button/);
      expect(ctx.prUrl).toBe(PR);
      expect(ctx.commenter).toBe("bot");
      expect(ctx.commenterLogin).toBe("cursor[bot]");
      expect(ctx.changedFiles).toEqual(["src/ui.ts"]);
      expect(ctx.diffSummary).toBe("diff here");
    });
  });

  it("stops automated review follow-ups when post-PR cap is exhausted", async () => {
    await withIsolatedData(async () => {
      const { coder, followUps } = countingCoder();
      const memory = memoryStub();
      await memory.saveJob({
        eventId: "1",
        status: "pr_opened",
        detail: PR,
        createdAt: "2026-01-01T00:00:00.000Z",
        ticketId: "GH-cap",
        repoUrl: "https://github.com/a/b.git",
        branch: "agent/7",
        agentId: "bc-7",
      });
      for (let i = 0; i < MAX_POST_PR_AUTOMATED_FOLLOW_UPS; i++) {
        await memory.saveJob({
          eventId: `${POST_PR_AUTO_EVENT_PREFIX}seed-${i}`,
          status: "ignored_duplicate",
          detail: PR,
          createdAt: `2026-01-01T00:0${i}:00.000Z`,
        });
      }

      const result = await processReview({
        comment: "Please rename the button label",
        commentId: "issue:cap",
        prUrl: PR,
        repoUrl: "https://github.com/a/b.git",
        branch: "agent/7",
        judge: judgeWithNotify(scriptedJudge(), () => "now"),
        coder,
        memory,
        notifier: notifierStub(),
        getMergeState: async () => openMerge(),
        fetchReviewContext: emptyReviewCtx,
      });
      expect(result.status).toBe("post_pr_cap_exceeded");
      expect(followUps()).toBe(0);
      const latest = (await memory.listJobs())
        .filter(
          (j) =>
            j.ticketId === "GH-cap" &&
            j.status === "needs_you" &&
            /automated fixes/i.test(j.detail),
        )
        .at(-1);
      expect(latest?.status).toBe("needs_you");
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
        judge: scriptedJudge(),
        coder,
        memory,
        notifier: notifierStub(),
        getMergeState: async () => openMerge(),
        fetchReviewContext: emptyReviewCtx,
      });
      expect(result.status).toBe("skipped_pr_paused");
      expect(followUps()).toBe(0);
    });
  });
});
