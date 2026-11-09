/**
 * Desk run-actions: pickup / prioritize / close / comment / intake / unarchive.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  deskClosePr,
  deskCommentPr,
  deskPickupTicket,
  deskPrioritizeTicket,
  deskRunIntake,
  deskUnarchiveTicket,
} from "../src/processHumanReply/deskActions.ts";
import { memoryStub, notifierStub, withIsolatedData } from "./helpers.ts";

vi.mock("../src/githubDeskOps.ts", () => ({
  fetchTicketById: vi.fn(async ({ ticketId }: { ticketId: string }) => ({
    id: ticketId,
    title: "Demo",
    body: "body",
    repoUrl: "https://github.com/a/b.git",
    url: `https://github.com/a/b/issues/${ticketId.replace(/\D/g, "")}`,
  })),
  closePullRequest: vi.fn(async ({ prUrl }: { prUrl: string }) => ({
    prUrl,
    number: 40,
  })),
  commentOnPullRequest: vi.fn(async () => ({
    commentUrl: "https://github.com/a/b/pull/40#issuecomment-1",
    number: 40,
  })),
  resolvePrUrlFromJobDetail: (detail?: string) => {
    if (!detail) return null;
    const m = detail.match(/https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/\d+/i);
    return m?.[0] ?? null;
  },
}));

vi.mock("../src/cloudAgentPrune.ts", () => ({
  archiveCloudAgent: vi.fn(async () => {}),
  unarchiveCloudAgent: vi.fn(async () => {}),
}));

vi.mock("../src/workspace.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/workspace.ts")>();
  return {
    ...actual,
    isAcceptingWork: vi.fn(async () => true),
    getEffectiveSettings: vi.fn(async () => ({
      maxCloudAgentSeats: 1,
      codingRepoUrl: "https://github.com/a/b.git",
      trackerLabel: "agent",
    })),
  };
});

vi.mock("../src/ticketIntake.ts", () => ({
  pollAndSendTickets: vi.fn(async () => ({
    picked: [{ id: "GH-9", title: "t", repoUrl: "https://github.com/a/b.git" }],
    skipped: [],
    eventIds: ["e1"],
    count: 1,
    skippedCount: 0,
    staleCleared: 0,
  })),
}));

describe("deskActions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("pickup emits worker/ticket.received", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const notifier = notifierStub();
      const send = vi.fn(async () => ({}));
      const result = await deskPickupTicket({
        text: "pick up GH-12",
        ticketId: "GH-12",
        candidates: ["GH-12"],
        briefTicketIds: [],
        jobs: [],
        memory,
        notifier,
        send,
      });
      expect(result.status).toBe("pickup_queued");
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "worker/ticket.received",
          data: expect.objectContaining({ ticketId: "GH-12" }),
        }),
      );
    });
  });

  it("pickup on needs_you retries instead of a hardcoded prioritize/PR blurb", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const notifier = notifierStub();
      const send = vi.fn(async () => ({}));
      const now = new Date().toISOString();
      const jobs = [
        {
          eventId: "ny1",
          status: "needs_you" as const,
          detail: [
            "## Setup blocked",
            "Kind: billing",
            "",
            "What happened",
            "Prepaid balance empty.",
            "",
            "What you should do",
            "Top up, then retry.",
          ].join("\n"),
          createdAt: now,
          ticketId: "GH-19",
          repoUrl: "https://github.com/a/b.git",
        },
      ];
      await memory.saveJob(jobs[0]!);
      const result = await deskPickupTicket({
        text: "Try again. Updated the api key",
        ticketId: "GH-19",
        candidates: ["GH-19"],
        briefTicketIds: [],
        jobs,
        memory,
        notifier,
        send,
        draft: "Retrying with your updated setup.",
      });
      expect(result.status).toBe("pickup_retry");
      expect(result.detail).toBe("GH-19");
      const sentText = String(
        (send.mock.calls[0]?.[0] as { data?: { text?: string } })?.data?.text ??
          "",
      );
      expect(sentText).toContain("## Human answer");
      // Must code the real ticket — never the Setup blocked shell.
      expect(sentText).toMatch(/GH-19: Demo/);
      expect(sentText).not.toMatch(/^## Setup blocked/m);
      expect(notifier.bodies.some((b) => /Retrying with your updated setup/i.test(b))).toBe(
        true,
      );
      expect(
        notifier.bodies.some((b) => /prioritize|open PR/i.test(b)),
      ).toBe(false);
    });
  });

  it("prioritize sets P0 and archives one competitor when seats are full", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const now = new Date().toISOString();
      await memory.saveJob({
        eventId: "r1",
        status: "running",
        detail: "other work",
        createdAt: now,
        ticketId: "GH-1",
        repoUrl: "https://github.com/a/b.git",
        agentId: "bc-other",
        priority: "P2",
      });
      await memory.saveJob({
        eventId: "q1",
        status: "queued",
        detail: "want this",
        createdAt: now,
        ticketId: "GH-2",
        repoUrl: "https://github.com/a/b.git",
        priority: "P2",
      });
      const jobs = await memory.listJobs();
      const send = vi.fn(async () => ({}));
      const { archiveCloudAgent } = await import("../src/cloudAgentPrune.ts");
      const result = await deskPrioritizeTicket({
        text: "prioritize GH-2",
        ticketId: "GH-2",
        candidates: ["GH-2"],
        briefTicketIds: [],
        jobs,
        memory,
        notifier: notifierStub(),
        send,
      });
      expect(result.status).toBe("prioritized");
      expect(archiveCloudAgent).toHaveBeenCalledWith({ agentId: "bc-other" });
      const rows = await memory.listJobs();
      expect(
        rows.filter((j) => j.ticketId === "GH-1").at(-1)?.status,
      ).toBe("archived");
      expect(rows.filter((j) => j.ticketId === "GH-2").some((j) => j.priority === "P0")).toBe(
        true,
      );
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "worker/ticket.received",
          data: expect.objectContaining({ ticketId: "GH-2" }),
        }),
      );
    });
  });

  it("close_pr closes on GitHub and marks pr_closed", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      await memory.saveJob({
        eventId: "1",
        status: "pr_opened",
        detail: "https://github.com/a/b/pull/40",
        createdAt: new Date().toISOString(),
        ticketId: "GH-40",
        repoUrl: "https://github.com/a/b.git",
      });
      const result = await deskClosePr({
        text: "close the PR for GH-40",
        ticketId: "GH-40",
        candidates: ["GH-40"],
        briefTicketIds: [],
        jobs: await memory.listJobs(),
        memory,
        notifier: notifierStub(),
      });
      expect(result.status).toBe("pr_closed_desk");
      expect((await memory.listJobs()).at(-1)?.status).toBe("pr_closed");
    });
  });

  it("comment_pr posts a GitHub comment", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      await memory.saveJob({
        eventId: "1",
        status: "pr_opened",
        detail: "https://github.com/a/b/pull/40",
        createdAt: new Date().toISOString(),
        ticketId: "GH-40",
        repoUrl: "https://github.com/a/b.git",
      });
      const result = await deskCommentPr({
        text: "comment on the PR: please rebase",
        ticketId: "GH-40",
        candidates: ["GH-40"],
        briefTicketIds: [],
        jobs: await memory.listJobs(),
        notifier: notifierStub(),
        prComment: "please rebase",
      });
      expect(result.status).toBe("pr_commented");
      const { commentOnPullRequest } = await import("../src/githubDeskOps.ts");
      expect(commentOnPullRequest).toHaveBeenCalledWith(
        expect.objectContaining({ body: "please rebase" }),
      );
    });
  });

  it("run_intake calls pollAndSendTickets", async () => {
    await withIsolatedData(async () => {
      const result = await deskRunIntake({
        text: "run intake now",
        memory: memoryStub(),
        notifier: notifierStub(),
        send: vi.fn(async () => ({})),
      });
      expect(result.status).toBe("intake_ran");
      expect(result.detail).toBe("1");
    });
  });

  it("unarchive restores an archived job", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      await memory.saveJob({
        eventId: "1",
        status: "pr_opened",
        detail: "https://github.com/a/b/pull/40",
        createdAt: "2026-01-01T00:00:00.000Z",
        ticketId: "GH-40",
        agentId: "bc-1",
      });
      await memory.saveJob({
        eventId: "2",
        status: "archived",
        detail: "archived — was pr_opened: https://github.com/a/b/pull/40",
        createdAt: "2026-01-02T00:00:00.000Z",
        ticketId: "GH-40",
        agentId: "bc-1",
      });
      const result = await deskUnarchiveTicket({
        text: "unarchive GH-40",
        ticketId: "GH-40",
        candidates: ["GH-40"],
        briefTicketIds: [],
        memory,
        notifier: notifierStub(),
      });
      expect(result.status).toBe("unarchived");
      expect((await memory.listJobs()).at(-1)?.status).toBe("pr_opened");
    });
  });
});
