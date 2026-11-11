/**
 * Layer 4 — Memory: compaction, PR reconcile (hard close + Judge watch/pause), budget.
 */
import { describe, expect, it } from "vitest";
import {
  compactJobRecords,
  compactMemory,
} from "../src/memory.ts";
import { findJobByPrUrl, latestByTicketId } from "../src/jobState.ts";
import { reconcilePullRequests } from "../src/reconcilePrs.ts";
import {
  getMonthSpendUsd,
  getTodaySpendUsd,
  recordSpendUsd,
} from "../src/budget.ts";
import type { JobRecord } from "../src/ports.ts";
import {
  judgeWithPrJudge,
  memoryStub,
  scriptedJudge,
  withIsolatedData,
} from "./helpers.ts";

function openState(overrides: {
  draft?: boolean;
  state?: "open" | "closed";
  merged?: boolean;
  number?: number;
  prUrl?: string;
}) {
  const prUrl = overrides.prUrl ?? "https://github.com/a/b/pull/3";
  return {
    prUrl,
    number: overrides.number ?? 3,
    state: overrides.state ?? ("open" as const),
    draft: overrides.draft ?? false,
    merged: overrides.merged ?? false,
    title: "Test PR",
    mergeable: true as boolean | null,
    mergeableState: "clean",
    headSha: "h".repeat(40),
    baseSha: "b".repeat(40),
    baseRef: "main",
    conflicting: false,
  };
}

describe("compactJobRecords", () => {
  it("keeps latest per ticket and backfills agentId from history", () => {
    const jobs: JobRecord[] = [
      {
        eventId: "1",
        status: "running",
        detail: "work",
        createdAt: "2026-01-01T00:00:00.000Z",
        ticketId: "GH-1",
        repoUrl: "https://github.com/a/b.git",
        summary: "Wire digest priorities",
        priority: "P0",
      },
      {
        eventId: "2",
        status: "pr_opened",
        detail: "https://github.com/a/b/pull/1",
        createdAt: "2026-01-01T01:00:00.000Z",
        ticketId: "GH-1",
        agentId: "bc-1",
        branch: "agent/x",
      },
      {
        eventId: "3",
        status: "ignored_duplicate",
        detail: "dup",
        createdAt: "2026-01-01T02:00:00.000Z",
        ticketId: "GH-1",
      },
    ];

    const out = compactJobRecords(jobs);
    expect(out).toHaveLength(1);
    expect(out[0]?.agentId).toBe("bc-1");
    expect(out[0]?.repoUrl).toBe("https://github.com/a/b.git");
    expect(out[0]?.summary).toBe("Wire digest priorities");
    expect(out[0]?.priority).toBe("P0");
  });

  it("backfills prUrl when the latest row is not pr_opened", () => {
    const jobs: JobRecord[] = [
      {
        eventId: "1",
        status: "pr_opened",
        detail: "https://github.com/a/b/pull/7",
        createdAt: "2026-01-01T00:00:00.000Z",
        ticketId: "GH-7",
        agentId: "bc-7",
        branch: "agent/7",
      },
      {
        eventId: "2",
        status: "needs_you",
        detail: "confirm approach",
        createdAt: "2026-01-01T01:00:00.000Z",
        ticketId: "GH-7",
      },
    ];
    const out = compactJobRecords(jobs);
    expect(out).toHaveLength(1);
    expect(out[0]?.prUrl).toBe("https://github.com/a/b/pull/7");
  });

  it("preserves post-pr auto counter rows and drops superseded archived", async () => {
    const {
      dropSupersededArchived,
      harvestArchivedCoderHint,
      compactJobRecords: compact,
    } = await import("../src/memory.ts");
    const { POST_PR_AUTO_EVENT_PREFIX, POST_PR_WAIVE_PREFIX } = await import(
      "../src/postPrAutomatedCap.ts"
    );
    const jobs: JobRecord[] = [
      {
        eventId: "arch-1",
        status: "archived",
        detail: "archived — was pr_opened: https://github.com/a/b/pull/9",
        createdAt: "2026-01-01T00:00:00.000Z",
        ticketId: "owner/repo#9",
        agentId: "bc-keep",
        branch: "agent/9",
        agentUrl: "https://cursor.com/agents/bc-keep",
      },
      {
        eventId: "live-1",
        status: "needs_you",
        detail: "ask",
        createdAt: "2026-01-01T01:00:00.000Z",
        ticketId: "owner/repo#9",
      },
      {
        eventId: `${POST_PR_AUTO_EVENT_PREFIX}review-t-1`,
        status: "ignored_duplicate",
        detail: "https://github.com/a/b/pull/9",
        createdAt: "2026-01-01T02:00:00.000Z",
        ticketId: "owner/repo#9",
      },
      {
        eventId: `${POST_PR_WAIVE_PREFIX}2026-11-10T23:59:59.999Z|https://github.com/a/b/pull/9`,
        status: "ignored_duplicate",
        detail: "https://github.com/a/b/pull/9",
        createdAt: "2026-01-01T02:01:00.000Z",
      },
    ];
    expect(harvestArchivedCoderHint(jobs, "owner/repo#9")).toMatchObject({
      agentId: "bc-keep",
      branch: "agent/9",
      prUrl: "https://github.com/a/b/pull/9",
    });
    const pruned = dropSupersededArchived(jobs, "owner/repo#9");
    expect(pruned.every((j) => j.status !== "archived")).toBe(true);
    const out = compact(pruned);
    const ticketRows = out.filter(
      (j) =>
        j.ticketId === "owner/repo#9" &&
        !j.eventId.startsWith(POST_PR_AUTO_EVENT_PREFIX),
    );
    expect(ticketRows).toHaveLength(1);
    expect(ticketRows[0]?.status).toBe("needs_you");
    expect(out.some((j) => j.eventId.startsWith(POST_PR_AUTO_EVENT_PREFIX))).toBe(
      true,
    );
    expect(out.some((j) => j.eventId.startsWith(POST_PR_WAIVE_PREFIX))).toBe(
      true,
    );
  });
});

describe("reconcilePullRequests", () => {
  it("hard-closes merged/closed PRs without asking Judge", async () => {
    const memory = memoryStub();
    await memory.saveJob({
      eventId: "1",
      status: "pr_opened",
      detail: "https://github.com/a/b/pull/3",
      createdAt: "2026-01-01T00:00:00.000Z",
      ticketId: "GH-3",
      repoUrl: "https://github.com/a/b.git",
      branch: "agent/3",
      agentId: "bc-3",
    });

    let jevCalled = false;
    const judge = judgeWithPrJudge(scriptedJudge(), () => {
      jevCalled = true;
      return { action: "watch", reason: "should-not-run" };
    });

    const result = await reconcilePullRequests({
      memory, judge,
      getMergeState: async () =>
        openState({ state: "closed", merged: true }),
    });

    expect(jevCalled).toBe(false);
    expect(result.closed).toHaveLength(1);
    expect(latestByTicketId(memory.rows).get("GH-3")?.status).toBe("pr_closed");
    expect(
      findJobByPrUrl({
        jobs: memory.rows,
        prUrl: "https://github.com/a/b/pull/3",
      }),
    ).toBeUndefined();
  });

  it("asks Judge to pause draft PRs (no review follow-ups)", async () => {
    const memory = memoryStub();
    await memory.saveJob({
      eventId: "1",
      status: "pr_opened",
      detail: "https://github.com/a/b/pull/8",
      createdAt: "2026-01-01T00:00:00.000Z",
      ticketId: "GH-8",
      repoUrl: "https://github.com/a/b.git",
      branch: "agent/8",
    });

    const result = await reconcilePullRequests({
      memory,
      judge: scriptedJudge(),
      getMergeState: async () =>
        openState({ draft: true, prUrl: "https://github.com/a/b/pull/8", number: 8 }),
    });

    expect(result.paused).toHaveLength(1);
    expect(latestByTicketId(memory.rows).get("GH-8")?.status).toBe("pr_paused");
    expect(
      findJobByPrUrl({
        jobs: memory.rows,
        prUrl: "https://github.com/a/b/pull/8",
      }),
    ).toBeUndefined();
  });

  it("resumes watching when a paused PR leaves draft", async () => {
    const memory = memoryStub();
    await memory.saveJob({
      eventId: "1",
      status: "pr_paused",
      detail: "https://github.com/a/b/pull/9",
      createdAt: "2026-01-01T00:00:00.000Z",
      ticketId: "GH-9",
      repoUrl: "https://github.com/a/b.git",
      branch: "agent/9",
    });

    const result = await reconcilePullRequests({
      memory,
      judge: scriptedJudge(),
      getMergeState: async () =>
        openState({ draft: false, prUrl: "https://github.com/a/b/pull/9", number: 9 }),
    });

    expect(result.resumed).toHaveLength(1);
    expect(latestByTicketId(memory.rows).get("GH-9")?.status).toBe("pr_opened");
  });

  it("treats missing PR (404) as closed", async () => {
    const memory = memoryStub();
    await memory.saveJob({
      eventId: "1",
      status: "pr_opened",
      detail: "https://github.com/a/b/pull/404",
      createdAt: "2026-01-01T00:00:00.000Z",
      ticketId: "GH-404",
    });

    await reconcilePullRequests({
      memory,
      judge: scriptedJudge(),
      getMergeState: async () => null,
    });

    expect(latestByTicketId(memory.rows).get("GH-404")?.status).toBe(
      "pr_closed",
    );
  });
});

describe("saveJob reactivation from archived", () => {
  it("carries prUrl and agent binding onto the live row", async () => {
    await withIsolatedData(async () => {
      const { memory } = await import("../src/memory.ts");
      await memory.saveJob({
        eventId: "arch",
        status: "archived",
        detail:
          "archived — was pr_opened: https://github.com/a/b/pull/12",
        createdAt: "2026-01-01T00:00:00.000Z",
        ticketId: "GH-12",
        agentId: "bc-12",
        branch: "agent/12",
      });
      await memory.saveJob({
        eventId: "live",
        status: "needs_you",
        detail: "confirm",
        createdAt: "2026-01-01T01:00:00.000Z",
        ticketId: "GH-12",
      });
      const jobs = await memory.listJobs();
      const live = jobs.find((j) => j.eventId === "live");
      expect(live?.prUrl).toBe("https://github.com/a/b/pull/12");
      expect(live?.agentId).toBe("bc-12");
      expect(live?.branch).toBe("agent/12");
      expect(jobs.some((j) => j.status === "archived")).toBe(false);
    });
  });
});

describe("compactMemory + per-workspace budget", () => {
  it("compacts the active workspace job file", async () => {
    await withIsolatedData(async () => {
      const { memory } = await import("../src/memory.ts");
      await memory.saveJob({
        eventId: "a",
        status: "running",
        detail: "x",
        createdAt: "2026-01-01T00:00:00.000Z",
        ticketId: "GH-7",
      });
      await memory.saveJob({
        eventId: "b",
        status: "pr_opened",
        detail: "https://github.com/a/b/pull/7",
        createdAt: "2026-01-01T01:00:00.000Z",
        ticketId: "GH-7",
        agentId: "bc-7",
      });
      await memory.saveJob({
        eventId: "c",
        status: "ignored_duplicate",
        detail: "dup",
        createdAt: "2026-01-01T02:00:00.000Z",
        ticketId: "GH-7",
      });

      const result = await compactMemory(memory);
      expect(result.before).toBe(3);
      expect(result.after).toBe(1);
      expect((await memory.listJobs())[0]?.agentId).toBe("bc-7");
    });
  });

  it("stores budget under the active workspace", async () => {
    await withIsolatedData(async () => {
      expect(await getTodaySpendUsd()).toBe(0);
      await recordSpendUsd(1.25);
      expect(await getTodaySpendUsd()).toBe(1.25);
      expect(await getMonthSpendUsd()).toBe(1.25);
    });
  });
});
