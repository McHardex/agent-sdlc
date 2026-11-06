/**
 * Natural-language human replies (Telegram/Slack share processHumanReply).
 */
import { describe, expect, it } from "vitest";
import { processHumanReply } from "../src/processHumanReply.ts";
import {
  memoryStub,
  notifierStub,
  scriptedJudge,
  withIsolatedData,
} from "./helpers.ts";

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
      expect(notifier.titles.some((t) => /coding again/i.test(t))).toBe(true);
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

  it("answers with factory status when nothing is waiting (F6)", async () => {
    await withIsolatedData(async () => {
      let bodyIsHtml: boolean | undefined;
      const base = notifierStub();
      const notifier = {
        ...base,
        async notify(input: Parameters<typeof base.notify>[0]) {
          bodyIsHtml = input.bodyIsHtml;
          return base.notify(input);
        },
      };
      const result = await processHumanReply({
        text: "hello",
        source: "telegram",
        memory: memoryStub(),
        judge: scriptedJudge(),
        notifier,
      });
      expect(result.status).toBe("factory_status");
      expect(notifier.titles.some((t) => /status|Factory/i.test(t))).toBe(true);
      expect(bodyIsHtml).toBe(true);
    });
  });

  it("answers clarifying questions without echoing them as the ask", async () => {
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

      expect(result.status).toBe("human_question");
      const body = notifier.bodies.at(-1) ?? "";
      expect(body).toMatch(/You asked:/i);
      expect(body).toMatch(/blue or green/i);
      expect(body).not.toMatch(/^What is the label on the CTA\?$/m);
      expect(memory.rows.at(-1)?.detail).toContain("## Thread");
      expect(notifier.titles.at(-1)).toMatch(/what I know/i);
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
