import { describe, expect, it, vi } from "vitest";
import { processHumanReply } from "../src/processHumanReply.ts";
import { memory } from "../src/memory.ts";
import {
  memoryStub,
  scriptedJudge,
  withIsolatedData,
} from "./helpers.ts";

vi.mock("../src/briefChatUnderstand.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/briefChatUnderstand.ts")>();
  return {
    ...actual,
    understandBriefChat: async ({
      text,
    }: {
      text: string;
      openNeedsYou?: string;
    }) => {
      const t = text.toLowerCase();
      if (/\bspend\b|\bbudget\b/.test(t)) {
        return {
          understanding: "Ask about Cursor spend",
          action: "ticket_question" as const,
          reply:
            "Cursor coding spend is $0.0000 today because no Cloud Agent run succeeded. Failed creates (e.g. Ultra concurrent limit) do not bill. Judge spend may still be tiny.",
        };
      }
      if (/what's next|status|running/.test(t)) {
        return {
          understanding: "Factory status",
          action: "overview_status" as const,
          reply: "Here is the factory board.",
        };
      }
      if (/^(blue|green|skip|implement|plan)\b/i.test(t.trim())) {
        return {
          understanding: "Answering needs_you",
          action: "answer_needs_you" as const,
          reply: "",
          ticketId: "GH-101",
        };
      }
      return {
        understanding: "Generic",
        action: "ticket_question" as const,
        reply: `You asked: ${text}`,
      };
    },
  };
});

describe("processHumanReply factory status", () => {
  it("answers status asks via Manager desk (no Judge, no template board)", async () => {
    await withIsolatedData(async () => {
      const notify = vi.fn(async () => {});
      const result = await processHumanReply({
        text: "what's next?",
        source: "test",
        memory,
        judge: scriptedJudge(),
        notifier: { notify },
      });
      expect(result.status).toBe("chat_reply");
      expect(notify).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Factory",
          bodyIsHtml: true,
        }),
      );
      const body = String(notify.mock.calls.at(-1)?.[0]?.body ?? "");
      expect(body).toMatch(/factory board|Factory desk|Running|spend/i);
    });
  });

  it("routes spend asks to the desk with a real reply even when needs_you is open", async () => {
    await withIsolatedData(async () => {
      const mem = memoryStub();
      await mem.saveJob({
        eventId: "1",
        status: "needs_you",
        detail: "coder failed 3 times: Upgrade to Ultra",
        createdAt: new Date().toISOString(),
        ticketId: "GH-101",
        repoUrl: "https://github.com/a/b.git",
      });
      const judge = scriptedJudge();
      const spy = vi.spyOn(judge, "judgeHumanReply");
      const notify = vi.fn(async () => {});
      const result = await processHumanReply({
        text: "Why is the cursor spend 0?",
        source: "telegram",
        memory: mem,
        judge,
        notifier: { notify },
      });
      expect(result.status).toBe("chat_reply");
      expect(spy).not.toHaveBeenCalled();
      const body = String(notify.mock.calls.at(-1)?.[0]?.body ?? "");
      expect(body).toMatch(/Cursor coding spend|\$0|Cloud Agent/i);
      expect(body).not.toMatch(/pending decision/i);
    });
  });
});
