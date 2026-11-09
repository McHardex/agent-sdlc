/**
 * Natural-language human replies (Telegram/Slack share processHumanReply).
 */
import { describe, expect, it, vi } from "vitest";
import { processHumanReply } from "../src/processHumanReply.ts";
import {
  memoryStub,
  notifierStub,
  scriptedJudge,
  withIsolatedData,
} from "./helpers.ts";

vi.mock("../src/briefChatUnderstand.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/briefChatUnderstand.ts")>();
  return {
    ...actual,
    understandBriefChat: async ({ text }: { text: string }) => {
      const t = text.toLowerCase();
      if (/^(hi|hello|hey)\b/.test(t) || /status|running|what's next/.test(t)) {
        return {
          understanding: "Greeting / status",
          action: "overview_status" as const,
          reply: "Factory is idle — nothing running or waiting on you.",
        };
      }
      if (/\?/.test(t) || /\b(what|why|how|label|cta)\b/.test(t)) {
        return {
          understanding: "Side question while needs_you open",
          action: "ticket_question" as const,
          reply: "I only have the pending color decision on file for that ticket.",
        };
      }
      if (/^(blue|green|skip|use blue)\b/i.test(t.trim())) {
        return {
          understanding: "Answering needs_you",
          action: "answer_needs_you" as const,
          reply: "",
        };
      }
      return {
        understanding: "Generic",
        action: "ticket_question" as const,
        reply: `Desk note: ${text}`,
      };
    },
  };
});

describe("processHumanReply", () => {
  it("resumes coding when Judge says resume_coding", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const notifier = notifierStub();
      const sent: unknown[] = [];

      await memory.saveJob({
        eventId: "1",
        status: "needs_you",
        detail: "Which color for the button?",
        createdAt: "2026-01-01T00:00:00.000Z",
        ticketId: "GH-50",
        repoUrl: "https://github.com/a/b.git",
      });

      const result = await processHumanReply({
        text: "Use blue",
        source: "test",
        memory,
        judge: scriptedJudge(),
        notifier,
        send: async (events) => {
          sent.push(events);
        },
      });

      expect(result.status).toBe("resumed");
      expect(sent).toHaveLength(1);
      const payload = sent[0] as { data: { text: string; ticketId: string } };
      expect(payload.data.ticketId).toBe("GH-50");
      expect(payload.data.text).toContain("## Human answer");
      expect(payload.data.text).toContain("Use blue");
      expect(memory.rows.some((j) => j.status === "abandoned")).toBe(true);
      expect(notifier.titles.some((t) => /resuming/i.test(t))).toBe(true);
    });
  });

  it("dismisses when the human cancels", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      await memory.saveJob({
        eventId: "1",
        status: "needs_you",
        detail: "Ship the redesign?",
        createdAt: "2026-01-01T00:00:00.000Z",
        ticketId: "GH-51",
        repoUrl: "https://github.com/a/b.git",
      });

      const result = await processHumanReply({
        text: "skip this",
        source: "telegram",
        memory,
        judge: scriptedJudge(),
        notifier: notifierStub(),
        send: async () => ({}),
      });

      expect(result.status).toBe("dismissed");
      expect(memory.rows.at(-1)?.status).toBe("ignored_noise");
    });
  });

  it("answers greetings via Manager desk when nothing is waiting (F6)", async () => {
    await withIsolatedData(async () => {
      const notifier = notifierStub();
      const result = await processHumanReply({
        text: "hello",
        source: "telegram",
        memory: memoryStub(),
        judge: scriptedJudge(),
        notifier,
      });
      expect(result.status).toBe("chat_reply");
      expect(notifier.titles.some((t) => /Factory/i.test(t))).toBe(true);
      expect(notifier.bodies.at(-1)).toMatch(/idle|running|Factory/i);
    });
  });

  it("answers clarifying questions from desk facts without echoing them as the ask", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const notifier = notifierStub();
      await memory.saveJob({
        eventId: "1",
        status: "needs_you",
        detail: "Which button color — blue or green?",
        createdAt: "2026-01-01T00:00:00.000Z",
        ticketId: "GH-53",
        repoUrl: "https://github.com/a/b.git",
      });

      const result = await processHumanReply({
        text: "What is the label on the CTA?",
        source: "telegram",
        memory,
        judge: scriptedJudge(),
        notifier,
      });

      // Desk gate routes ? / clarifiers away from Judge templates.
      expect(result.status).toBe("chat_reply");
      const body = notifier.bodies.at(-1) ?? "";
      expect(body).toMatch(/pending|color|decision|GH-53|label/i);
      expect(body).not.toMatch(/^What is the label on the CTA\?$/m);
      expect(body).not.toMatch(/From the open ticket I only have this pending decision/i);
    });
  });

  it("honors button judgmentOverride without calling Judge", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const sent: unknown[] = [];
      await memory.saveJob({
        eventId: "1",
        status: "needs_you",
        detail: "blue or green?",
        createdAt: "2026-01-01T00:00:00.000Z",
        ticketId: "GH-52",
        repoUrl: "https://github.com/a/b.git",
      });

      const result = await processHumanReply({
        text: "green",
        source: "telegram",
        memory,
        judge: scriptedJudge(),
        notifier: notifierStub(),
        judgmentOverride: {
          action: "resume_coding",
          ticketId: "GH-52",
          note: "green",
          reason: "telegram:button",
        },
        send: async (events) => {
          sent.push(events);
        },
      });

      expect(result.status).toBe("resumed");
      const payload = sent[0] as { data: { text: string } };
      expect(payload.data.text).toContain("green");
    });
  });
});
