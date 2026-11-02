/**
 * Morning-brief follow-up: Q&A then continue_pr / dismiss from Telegram NL.
 */
import { describe, expect, it, vi } from "vitest";
import { processHumanReply } from "../src/processHumanReply.ts";
import { saveLastBrief } from "../src/lastBrief.ts";
import { saveBriefThread } from "../src/briefThread.ts";
import type { CoderPort } from "../src/ports.ts";
import {
  memoryStub,
  notifierStub,
  scriptedJev,
  withIsolatedData,
} from "./helpers.ts";

vi.mock("../src/briefAnswer.ts", () => ({
  answerBriefQuestion: async ({
    humanText,
    item,
  }: {
    humanText: string;
    item: { ticketId: string; summary?: string };
  }) =>
    [
      `Direct answer for ${item.ticketId}.`,
      item.summary ? `Context: ${item.summary}` : "",
      `You asked: ${humanText}`,
    ]
      .filter(Boolean)
      .join("\n"),
}));

async function seedBrief() {
  await saveLastBrief({
    sentAt: "2026-11-02T08:00:00.000Z",
    items: [
      {
        ticketId: "GH-30",
        status: "pr_opened",
        section: "review",
        rank: 1,
        summary: "Wire spend display",
        blurb: "Shows Cursor and Jev spend in the morning digest.",
        prUrl: "https://github.com/a/b/pull/40",
        repoUrl: "https://github.com/a/b.git",
        branch: "cursor/gh-30-spend",
        agentId: "agent-30",
        priority: "P0",
      },
      {
        ticketId: "GH-31",
        status: "pr_opened",
        section: "review",
        rank: 2,
        summary: "Fix briefing cards",
        prUrl: "https://github.com/a/b/pull/41",
        repoUrl: "https://github.com/a/b.git",
        branch: "cursor/gh-31-brief",
        agentId: "agent-31",
      },
    ],
  });
}

describe("brief follow-up", () => {
  it("answers a question about a brief item (Phase 1)", async () => {
    await withIsolatedData(async () => {
      await seedBrief();
      const notifier = notifierStub();
      const result = await processHumanReply({
        text: "What's GH-30 about?",
        source: "telegram",
        memory: memoryStub(),
        jev: scriptedJev(),
        notifier,
      });
      expect(result.status).toBe("brief_answer");
      expect(result.detail).toBe("GH-30");
      expect(notifier.titles.at(-1)).toMatch(/GH-30/);
      expect(notifier.bodies.at(-1)).toMatch(/Direct answer for GH-30/);
      expect(notifier.bodies.at(-1)).toMatch(/Wire spend display/);
    });
  });

  it("keeps focus so a follow-up question does not ask which item", async () => {
    await withIsolatedData(async () => {
      await seedBrief();
      await saveBriefThread({
        focusTicketId: "GH-30",
        turns: [
          {
            role: "human",
            text: "Help me understand PR 40",
            at: "2026-11-02T12:00:00.000Z",
          },
          {
            role: "assistant",
            text: "It wires spend display.",
            at: "2026-11-02T12:00:01.000Z",
          },
        ],
        updatedAt: "2026-11-02T12:00:01.000Z",
      });
      const notifier = notifierStub();
      const result = await processHumanReply({
        text: "What brand?",
        source: "telegram",
        memory: memoryStub(),
        jev: scriptedJev(),
        notifier,
      });
      expect(result.status).toBe("brief_answer");
      expect(result.detail).toBe("GH-30");
      expect(notifier.bodies.at(-1)).toMatch(/What brand/);
    });
  });

  it("asks which item when the target is ambiguous", async () => {
    await withIsolatedData(async () => {
      await seedBrief();
      const notifier = notifierStub();
      const result = await processHumanReply({
        text: "tell me more about that",
        source: "telegram",
        memory: memoryStub(),
        jev: scriptedJev(),
        notifier,
      });
      expect(result.status).toBe("brief_clarify");
      expect(notifier.bodies.at(-1)).toMatch(/Which brief item/i);
      expect(notifier.bodies.at(-1)).toMatch(/GH-30/);
    });
  });

  it("falls back to factory status when there is no brief", async () => {
    await withIsolatedData(async () => {
      const notifier = notifierStub();
      const result = await processHumanReply({
        text: "hello",
        source: "telegram",
        memory: memoryStub(),
        jev: scriptedJev(),
        notifier,
      });
      expect(result.status).toBe("status");
      expect(notifier.titles.some((t) => /status|Factory/i.test(t))).toBe(true);
    });
  });

  it("keeps needs_you ahead of brief follow-up", async () => {
    await withIsolatedData(async () => {
      await seedBrief();
      const memory = memoryStub();
      await memory.saveJob({
        eventId: "1",
        status: "needs_you",
        detail: "Which color?",
        createdAt: "2026-01-01T00:00:00.000Z",
        ticketId: "GH-99",
        repoUrl: "https://github.com/a/b.git",
      });
      const result = await processHumanReply({
        text: "Use blue",
        source: "telegram",
        memory,
        jev: scriptedJev(),
        notifier: notifierStub(),
        send: async () => ({}),
      });
      expect(result.status).toBe("resumed");
      expect(result.detail).toBe("GH-99");
    });
  });

  it("answers close-PR asks via LLM and never calls the coder", async () => {
    await withIsolatedData(async () => {
      await seedBrief();
      await saveBriefThread({
        focusTicketId: "GH-30",
        turns: [],
        updatedAt: "2026-11-02T12:00:00.000Z",
      });
      const followUp = vi.fn(async () => ({ pushed: true as const }));
      const coder: CoderPort = {
        startTask: vi.fn(),
        followUp,
        steer: vi.fn(),
      };
      const notifier = notifierStub();
      const result = await processHumanReply({
        text: "Close the PR for me — can you do that?",
        source: "telegram",
        memory: memoryStub(),
        jev: scriptedJev(),
        notifier,
        coder,
      });
      expect(result.status).toBe("brief_answer");
      expect(result.detail).toBe("GH-30");
      expect(followUp).not.toHaveBeenCalled();
      expect(notifier.bodies.at(-1)).toMatch(/Close the PR/i);
      expect(notifier.bodies.at(-1)).not.toMatch(/leaving .* alone/i);
    });
  });

  it("clarifies when keep-working has no ticket and no focus", async () => {
    await withIsolatedData(async () => {
      await seedBrief();
      const followUp = vi.fn(async () => ({ pushed: true as const }));
      const result = await processHumanReply({
        text: "keep working, not ready yet",
        source: "telegram",
        memory: memoryStub(),
        jev: scriptedJev(),
        notifier: notifierStub(),
        coder: {
          startTask: vi.fn(),
          followUp,
          steer: vi.fn(),
        },
      });
      expect(result.status).toBe("brief_clarify");
      expect(followUp).not.toHaveBeenCalled();
    });
  });
});
