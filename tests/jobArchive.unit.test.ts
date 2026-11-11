import { describe, expect, it, vi } from "vitest";
import type { JobRecord } from "../src/ports.ts";
import {
  cloudAgentReuseFromBinding,
  rememberedCloudAgentBinding,
  resolveExistingCloudAgentForTicket,
} from "../src/jobArchive.ts";
import { recordCloudAgentStart } from "../src/cloudAgentLedger.ts";
import { withIsolatedData } from "./helpers.ts";

describe("rememberedCloudAgentBinding", () => {
  it("finds agentId on an older row when the latest row dropped it", () => {
    const jobs: JobRecord[] = [
      {
        eventId: "a1",
        status: "running",
        detail: "ticket body",
        createdAt: "2026-11-10T10:00:00Z",
        ticketId: "acme/app#1",
        agentId: "bc-live",
        branch: "feature/x",
        repoUrl: "https://github.com/acme/app",
      },
      {
        eventId: "a2",
        status: "abandoned",
        detail: "human replied — resuming (telegram)",
        createdAt: "2026-11-10T11:00:00Z",
        ticketId: "acme/app#1",
        repoUrl: "https://github.com/acme/app",
      },
    ];
    expect(rememberedCloudAgentBinding(jobs, "acme/app#1")).toEqual({
      agentId: "bc-live",
      branch: "feature/x",
      prUrl: undefined,
      agentUrl: undefined,
    });
  });

  it("resolveExistingCloudAgentForTicket falls back to job history", async () => {
    const jobs: JobRecord[] = [
      {
        eventId: "m1",
        status: "needs_you",
        detail: "ask",
        createdAt: "2026-11-10T12:00:00Z",
        ticketId: "acme/app#8",
        agentId: "bc-mem",
      },
    ];
    await expect(
      resolveExistingCloudAgentForTicket("acme/app#8", jobs),
    ).resolves.toBe("bc-mem");
  });

  it("resolveFollowUpAgentId finds agent from job history without ledger row", async () => {
    const jobs: JobRecord[] = [
      {
        eventId: "h1",
        status: "needs_you",
        detail: "question",
        createdAt: "2026-11-10T12:00:00Z",
        ticketId: "acme/app#7",
        agentId: "bc-mem-only",
      },
    ];
    const { resolveFollowUpAgentId } = await import("../src/cloudAgentLedger.ts");
    const loadSpy = vi.spyOn(
      await import("../src/jobArchive.ts"),
      "loadWorkspaceJobRecords",
    );
    loadSpy.mockResolvedValue(jobs);
    await expect(
      resolveFollowUpAgentId({ ticketId: "acme/app#7" }),
    ).resolves.toBe("bc-mem-only");
    loadSpy.mockRestore();
  });

  it("resolveExistingCloudAgentForTicket prefers the ledger", async () => {
    await withIsolatedData(async () => {
      await recordCloudAgentStart({
        ticketId: "acme/app#9",
        agentId: "bc-9",
        reason: "start",
      });
      await expect(
        resolveExistingCloudAgentForTicket("acme/app#9", []),
      ).resolves.toBe("bc-9");
    });
  });

  it("ignores PR links embedded in running ticket bodies", () => {
    const jobs: JobRecord[] = [
      {
        eventId: "run1",
        status: "running",
        detail:
          "See https://github.com/acme/app/pull/99 for context\n\n## Goal\nShip",
        createdAt: "2026-11-10T11:00:00Z",
        ticketId: "acme/app#3",
        agentId: "bc-3",
      },
    ];
    expect(rememberedCloudAgentBinding(jobs, "acme/app#3").prUrl).toBeUndefined();
  });

  it("picks up a PR url from compacted archived detail", () => {
    const jobs: JobRecord[] = [
      {
        eventId: "arch-only",
        status: "archived",
        detail:
          "archived — was pr_opened: https://github.com/acme/app/pull/42",
        createdAt: "2026-11-10T12:00:00Z",
        ticketId: "acme/app#4",
        agentId: "bc-arch",
        branch: "agent/4",
      },
    ];
    expect(rememberedCloudAgentBinding(jobs, "acme/app#4")).toMatchObject({
      agentId: "bc-arch",
      branch: "agent/4",
      prUrl: "https://github.com/acme/app/pull/42",
    });
  });

  it("picks up a PR url from history", () => {
    const jobs: JobRecord[] = [
      {
        eventId: "p1",
        status: "pr_opened",
        detail: "https://github.com/acme/app/pull/9",
        createdAt: "2026-11-10T09:00:00Z",
        ticketId: "acme/app#2",
        agentId: "bc-2",
      },
      {
        eventId: "p2",
        status: "abandoned",
        detail: "bookkeeping",
        createdAt: "2026-11-10T10:00:00Z",
        ticketId: "acme/app#2",
      },
    ];
    expect(rememberedCloudAgentBinding(jobs, "acme/app#2").prUrl).toBe(
      "https://github.com/acme/app/pull/9",
    );
  });
});

describe("rememberedCloudAgentBinding PR selection", () => {
  it("uses pr_opened row PR, not links in a newer running detail", () => {
    const jobs: JobRecord[] = [
      {
        eventId: "run",
        status: "running",
        detail:
          "See https://github.com/acme/app/pull/999 for unrelated context",
        createdAt: "2026-11-10T12:00:00Z",
        ticketId: "acme/app#3",
        agentId: "bc-run",
        branch: "feature/run",
      },
      {
        eventId: "pr",
        status: "pr_opened",
        detail: "https://github.com/acme/app/pull/3",
        createdAt: "2026-11-10T11:00:00Z",
        ticketId: "acme/app#3",
        agentId: "bc-run",
        branch: "feature/run",
      },
    ];
    expect(rememberedCloudAgentBinding(jobs, "acme/app#3").prUrl).toBe(
      "https://github.com/acme/app/pull/3",
    );
  });
});

describe("cloudAgentReuseFromBinding", () => {
  const binding = {
    agentId: "bc-1",
    branch: "cursor/gh-stack-s01",
    prUrl: "https://github.com/acme/app/pull/1",
  };

  it("keeps layer 1 PR when continuing the same work", () => {
    const { workBranch, reusePr } = cloudAgentReuseFromBinding({
      binding,
      startingRef: "main",
    });
    expect(workBranch).toBe("cursor/gh-stack-s01");
    expect(reusePr).toBe(binding.prUrl);
  });

  it("drops layer 1 PR for stacked layer 2+ and uses promote startingRef", () => {
    const { workBranch, reusePr } = cloudAgentReuseFromBinding({
      binding,
      startingRef: "main",
      startingRefOverride: "cursor/gh-stack-s01",
      stackedPrLayer: 2,
    });
    expect(workBranch).toBe("cursor/gh-stack-s01");
    expect(reusePr).toBeUndefined();
  });
});
