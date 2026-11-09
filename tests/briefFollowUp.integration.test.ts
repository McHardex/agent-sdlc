/**
 * Telegram chat: context-backed Q&A + continue_pr from Manager LLM.
 */
import { describe, expect, it, vi } from "vitest";
import { processHumanReply } from "../src/processHumanReply.ts";
import { saveLastBrief } from "../src/lastBrief.ts";
import { saveBriefThread } from "../src/briefThread.ts";
import type { CloudAgentCoderPort } from "../src/ports.ts";
import {
  memoryStub,
  notifierStub,
  scriptedJudge,
  withIsolatedData,
} from "./helpers.ts";

vi.mock("../src/briefChatUnderstand.ts", () => ({
  understandBriefChat: async ({
    text,
    items,
    hintedTicketId,
    stackFacts,
  }: {
    text: string;
    items: Array<{ ticketId: string }>;
    hintedTicketId?: string;
    stackFacts?: string;
  }) => {
    const t = text.toLowerCase();
    // Short needs_you answers (color / plan) — Judge path, not desk.
    if (
      /^(use\s+)?(blue|green|red|skip|implement|plan|casual|formal)\b/.test(
        t.trim(),
      )
    ) {
      return {
        understanding: "Answering open needs_you",
        action: "answer_needs_you",
        reply: "",
      };
    }
    if (/^thanks\b|^ok\b|^got it\b/.test(t)) {
      return {
        understanding: "Ack",
        action: "ignore",
        reply: "Nothing needed from you right now.",
      };
    }
    if (
      /\b(keep working|continue|mocks?|refactor|implement|add tests|fix|change|use the|rename)\b/.test(
        t,
      )
    ) {
      const ticketId =
        hintedTicketId ??
        items.find((i) => t.includes(i.ticketId.toLowerCase()))?.ticketId;
      if (
        !ticketId &&
        items.length > 1 &&
        !items.some((i) => t.includes(i.ticketId.toLowerCase()))
      ) {
        return {
          understanding: "Coding instruction but ambiguous ticket",
          action: "ask_which_ticket",
          candidateTicketIds: items.map((i) => i.ticketId),
          reply: `Which ticket? ${items.map((i) => i.ticketId).join(", ")}`,
        };
      }
      return {
        understanding: "Wants coding changes",
        action: "coding_instruction",
        ticketId,
        coderInstruction: text,
        reply: `Got it — I'll push that to the coder on ${ticketId ?? "the PR"}.`,
      };
    }
    if (
      /\b(how to merge|merge (?:the |a )?stack|stacked pr|merge guide)\b/.test(t) ||
      /\b(anything running|what's running|what is running|status|what's next)\b/.test(t)
    ) {
      return {
        understanding: /merge|stack/.test(t)
          ? "Wants stack merge steps"
          : "Factory status",
        action: "overview_status",
        ticketId: /merge|stack/.test(t) ? hintedTicketId ?? "GH-30" : undefined,
        reply: /merge|stack/.test(t)
          ? [
              "From the stack facts on file:",
              stackFacts?.slice(0, 200) || "(no stack)",
              "",
              "Use Merge stack / gh stack merge on the ready tip. I will not merge for you.",
            ].join("\n")
          : "Nothing running right now — factory is idle.",
      };
    }
    if (/close the pr|merge/.test(t)) {
      return {
        understanding: "Asked to close/merge",
        action: "ticket_question",
        ticketId: hintedTicketId,
        reply: `Close the PR? I cannot close PRs from chat. You asked: ${text}`,
      };
    }
    if (
      !hintedTicketId &&
      items.length > 1 &&
      !items.some((i) => t.includes(i.ticketId.toLowerCase()))
    ) {
      return {
        understanding: "Ambiguous item",
        action: "ask_which_ticket",
        candidateTicketIds: items.map((i) => i.ticketId),
        reply: `Which brief item? ${items.map((i) => i.ticketId).join(", ")}`,
      };
    }
    const ticketId =
      hintedTicketId ??
      items.find((i) => t.includes(i.ticketId.toLowerCase()))?.ticketId ??
      items[0]?.ticketId;
    return {
      understanding: "Question about factory / brief",
      action: "ticket_question",
      ticketId,
      reply: [
        ticketId ? `Direct answer for ${ticketId}.` : "Factory answer.",
        `You asked: ${text}`,
      ].join("\n"),
    };
  },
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
        blurb: "Shows Cursor and Judge spend in the morning digest.",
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

describe("brief follow-up chat", () => {
  it("answers a question from context", async () => {
    await withIsolatedData(async () => {
      await seedBrief();
      const notifier = notifierStub();
      const result = await processHumanReply({
        text: "What's GH-30 about?",
        source: "telegram",
        memory: memoryStub(),
        judge: scriptedJudge(),
        notifier,
      });
      expect(result.status).toBe("chat_reply");
      expect(result.detail).toBe("GH-30");
      expect(notifier.bodies.at(-1)).toMatch(/Direct answer for GH-30/);
      expect(notifier.bodies.at(-1)).toMatch(/What's GH-30 about/);
    });
  });

  it("keeps focus so a follow-up question does not lose the ticket", async () => {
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
        judge: scriptedJudge(),
        notifier,
      });
      expect(result.status).toBe("chat_reply");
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
        judge: scriptedJudge(),
        notifier,
      });
      expect(result.status).toBe("ask_which_ticket");
      expect(notifier.bodies.at(-1)).toMatch(/Which brief item/i);
      expect(notifier.bodies.at(-1)).toMatch(/GH-30/);
      expect(notifier.choiceBatches.at(-1)?.some((c) => c.kind === "focus")).toBe(
        true,
      );
      expect(notifier.choiceBatches.at(-1)?.map((c) => c.value)).toEqual(
        expect.arrayContaining(["GH-30", "GH-31"]),
      );
    });
  });

  it("still chats when there is no brief", async () => {
    await withIsolatedData(async () => {
      const notifier = notifierStub();
      const result = await processHumanReply({
        text: "What does the morning digest include?",
        source: "telegram",
        memory: memoryStub(),
        judge: scriptedJudge(),
        notifier,
      });
      expect(result.status).toBe("chat_reply");
      expect(notifier.bodies.at(-1)).toMatch(/You asked/i);
    });
  });

  it("keeps needs_you ahead of idle chat", async () => {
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
        judge: scriptedJudge(),
        notifier: notifierStub(),
        send: async () => ({}),
      });
      expect(result.status).toBe("resumed");
      expect(result.detail).toBe("GH-99");
    });
  });

  it("answers merge asks with factory status (no coder gate)", async () => {
    await withIsolatedData(async () => {
      await seedBrief();
      const notifier = notifierStub();
      const result = await processHumanReply({
        text: "How to merge a stacked pr?",
        source: "telegram",
        memory: memoryStub(),
        judge: scriptedJudge(),
        notifier,
      });
      expect(result.status).toBe("chat_reply");
      expect(notifier.titles.length).toBeGreaterThan(0);
      expect(notifier.bodies.at(-1)).toMatch(/merge|stack/i);
    });
  });

  it("answers close-PR asks via chat and never calls the coder", async () => {
    await withIsolatedData(async () => {
      await seedBrief();
      await saveBriefThread({
        focusTicketId: "GH-30",
        turns: [],
        updatedAt: "2026-11-02T12:00:00.000Z",
      });
      const followUp = vi.fn(async () => ({ pushed: true as const }));
      const coder: CloudAgentCoderPort = {
        startTask: vi.fn(),
        followUp,
        steer: vi.fn(),
      };
      const notifier = notifierStub();
      const result = await processHumanReply({
        text: "Close the PR for me — can you do that?",
        source: "telegram",
        memory: memoryStub(),
        judge: scriptedJudge(),
        notifier,
        coder,
      });
      expect(result.status).toBe("chat_reply");
      expect(result.detail).toBe("GH-30");
      expect(followUp).not.toHaveBeenCalled();
      expect(notifier.bodies.at(-1)).toMatch(/Close the PR/i);
    });
  });

  it("continues coding from chat when asked for a mock-based approach", async () => {
    await withIsolatedData(async () => {
      await seedBrief();
      const memory = memoryStub();
      await memory.saveJob({
        eventId: "pr-30",
        status: "pr_opened",
        detail: "https://github.com/a/b/pull/40",
        createdAt: "2026-01-01T00:00:00.000Z",
        ticketId: "GH-30",
        repoUrl: "https://github.com/a/b.git",
        branch: "cursor/gh-30-spend",
        agentId: "agent-30",
      });
      const followUp = vi.fn(async () => ({ pushed: true as const }));
      const notifier = notifierStub();
      const result = await processHumanReply({
        text: "On GH-30, change it to use mocks instead of real API calls",
        source: "telegram",
        memory,
        judge: scriptedJudge(),
        notifier,
        coder: {
          startTask: vi.fn(),
          followUp,
          steer: vi.fn(),
        },
      });
      expect(result.status).toBe("brief_continued");
      expect(followUp).toHaveBeenCalled();
      expect(notifier.bodies.at(-1)).toMatch(/push that to the coder|Continuing|mocks/i);
    });
  });

  it("routes factory pulse questions as normal chat replies", async () => {
    await withIsolatedData(async () => {
      await seedBrief();
      await saveBriefThread({
        focusTicketId: "GH-30",
        turns: [],
        updatedAt: "2026-11-02T12:00:00.000Z",
      });
      const notifier = notifierStub();
      const result = await processHumanReply({
        text: "Anything running now?",
        source: "telegram",
        memory: memoryStub(),
        judge: scriptedJudge(),
        notifier,
      });
      expect(result.status).toBe("chat_reply");
      expect(notifier.bodies.at(-1)).toMatch(/running|idle|Factory/i);
    });
  });

  it("clarifies when keep-working has no ticket and no focus", async () => {
    await withIsolatedData(async () => {
      await seedBrief();
      const followUp = vi.fn(async () => ({ pushed: true as const }));
      const notifier = notifierStub();
      const result = await processHumanReply({
        text: "keep working, not ready yet",
        source: "telegram",
        memory: memoryStub(),
        judge: scriptedJudge(),
        notifier,
        coder: {
          startTask: vi.fn(),
          followUp,
          steer: vi.fn(),
        },
      });
      // No ticket + multiple brief items → ask which (2A)
      expect(result.status).toBe("ask_which_ticket");
      expect(followUp).not.toHaveBeenCalled();
      expect(notifier.choiceBatches.at(-1)?.some((c) => c.kind === "focus")).toBe(
        true,
      );
    });
  });

  it("does not steer the live coder for a ticket question", async () => {
    await withIsolatedData(async () => {
      await seedBrief();
      const memory = memoryStub();
      await memory.saveJob({
        eventId: "run-30",
        status: "running",
        detail: "Wire spend display",
        createdAt: new Date().toISOString(),
        ticketId: "GH-30",
        repoUrl: "https://github.com/a/b.git",
        branch: "cursor/gh-30-spend",
        agentId: "agent-30",
      });
      const steer = vi.fn(async () => ({ delivery: "steered" as const }));
      const notifier = notifierStub();
      const result = await processHumanReply({
        text: "What's GH-30 about?",
        source: "telegram",
        memory,
        judge: scriptedJudge(),
        notifier,
        coder: {
          startTask: vi.fn(),
          followUp: vi.fn(),
          steer,
        },
      });
      expect(result.status).toBe("chat_reply");
      expect(steer).not.toHaveBeenCalled();
      expect(notifier.bodies.at(-1)).toMatch(/Direct answer for GH-30|GH-30/);
    });
  });
});
