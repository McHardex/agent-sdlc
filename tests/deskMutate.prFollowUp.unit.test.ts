import { describe, expect, it, vi } from "vitest";
import { continueBriefPr } from "../src/processHumanReply/deskMutate.ts";
import {
  MAX_POST_PR_AUTOMATED_FOLLOW_UPS,
  POST_PR_AUTO_EVENT_PREFIX,
} from "../src/postPrAutomatedCap.ts";
import { latestByTicketId } from "../src/jobState.ts";
import { compactJobRecords } from "../src/memory.ts";
import { fakeCoder, memoryStub, notifierStub, withIsolatedData } from "./helpers.ts";

const PR = "https://github.com/McHardex/agent-sdlc/pull/114";

describe("continueBriefPr job status", () => {
  const prOpened = {
    eventId: "pr-1",
    status: "pr_opened" as const,
    detail: PR,
    createdAt: "2026-01-01T00:00:00.000Z",
    ticketId: "McHardex/agent-sdlc#112",
    repoUrl: "https://github.com/McHardex/agent-sdlc.git",
    branch: "cursor/112",
    agentId: "bc-1",
  };

  it("marks running while a post-PR follow-up runs, then pr_opened", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const notifier = notifierStub();
      await memory.saveJob(prOpened);
      const jobs = await memory.listJobs();
      const followUp = vi.fn(async () => {
        const head = compactJobRecords(await memory.listJobs()).find(
          (j) => j.ticketId === prOpened.ticketId,
        );
        expect(head?.status).toBe("running");
        return { pushed: true as const, prUrl: PR };
      });
      await continueBriefPr({
        text: "fix the review comment",
        ticketId: prOpened.ticketId!,
        jobs,
        memory,
        notifier,
        coder: { ...fakeCoder(), followUp },
        source: "test",
      });
      const head = compactJobRecords(await memory.listJobs()).find(
        (j) => j.ticketId === prOpened.ticketId,
      );
      expect(head?.status).toBe("pr_opened");
      expect(followUp).toHaveBeenCalled();
    });
  });

  it("leaves needs_you when post-PR cap blocks, not pr_opened", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const notifier = notifierStub();
      const ticketId = prOpened.ticketId!;
      await memory.saveJob(prOpened);
      for (let i = 0; i < MAX_POST_PR_AUTOMATED_FOLLOW_UPS; i++) {
        await memory.saveJob({
          eventId: `${POST_PR_AUTO_EVENT_PREFIX}seed-${i}`,
          status: "ignored_duplicate",
          detail: PR,
          createdAt: `2026-01-01T00:0${i}:00.000Z`,
          ticketId,
        });
      }
      const followUp = vi.fn();
      await continueBriefPr({
        text: "fix one more thing",
        ticketId,
        jobs: await memory.listJobs(),
        memory,
        notifier,
        coder: { ...fakeCoder(), followUp },
        source: "test",
      });
      expect(followUp).not.toHaveBeenCalled();
      const head = latestByTicketId(await memory.listJobs()).get(ticketId);
      expect(head?.status).toBe("needs_you");
      expect(head?.detail).toMatch(/automated fixes/i);
    });
  });
});
