/**
 * Mid-run steer + ASK_HUMAN parse + Judge model pick.
 */
import { describe, expect, it, vi } from "vitest";
import { parseAskHuman } from "../src/cloudAgentCoder.ts";
import { processHumanReply } from "../src/processHumanReply.ts";
import { buildNeedsYouNotify } from "../src/needsYouNotify.ts";
import {
  fakeCoder,
  memoryStub,
  notifierStub,
  scriptedJudge,
  withIsolatedData,
} from "./helpers.ts";

vi.mock("../src/briefChatUnderstand.ts", () => ({
  understandBriefChat: async ({
    text,
    hintedTicketId,
  }: {
    text: string;
    hintedTicketId?: string;
  }) => {
    const t = text.toLowerCase();
    if (/\b(what|status|how|why|any update)\b/.test(t)) {
      return {
        understanding: "Question",
        action: "ticket_question",
        ticketId: hintedTicketId ?? "GH-70",
        reply: `About the ticket: ${text}`,
      };
    }
    return {
      understanding: "Coding instruction",
      action: "coding_instruction",
      ticketId: hintedTicketId ?? "GH-70",
      coderInstruction: text,
      reply: "Sending that to the coder.",
    };
  },
}));

describe("parseAskHuman", () => {
  it("extracts the question after the marker", () => {
    expect(
      parseAskHuman("Working…\nASK_HUMAN: blue or green?\nThanks"),
    ).toBe("blue or green?");
    expect(parseAskHuman("no ask here")).toBeNull();
  });
});

describe("buildNeedsYouNotify", () => {
  it("leads with a clear question — not a ticket dump", () => {
    const ping = buildNeedsYouNotify({
      ticketId: "GH-9",
      ask: [
        "## Grill",
        "Which signup CTA color — brand blue or brand green? Suggested label: Sign up. Reply with color and label.",
        "",
        "Ticket:",
        "Live interactive stress for stacked delivery",
      ].join("\n"),
      taskPreview: [
        "## Goal",
        "Live interactive stress for stacked delivery + Manager LLM planner.",
        "",
        "## Preference to confirm (grill)",
        "Prefer brand blue for the signup CTA button, label Sign up.",
      ].join("\n"),
      summary: "Stacked signup prefs — confirm CTA then stack",
      repoUrl: "https://github.com/McHardex/agent-sdlc.git",
      agentUrl: "https://cursor.com/agents/bc-1",
      prUrl: "https://github.com/McHardex/agent-sdlc/pull/99",
    });
    expect(ping.title).toBe("Grill · GH-9");
    expect(ping.body).toContain("GH-9");
    expect(ping.body).toMatch(/Which signup CTA color/i);
    expect(ping.body).toMatch(/brand blue or brand green/i);
    expect(ping.body).not.toMatch(/## Goal/i);
    expect(ping.body).not.toMatch(/stacked delivery/i);
    expect(ping.body).toContain("issues/9");
    expect(ping.body).toContain("pull/99");
    expect(ping.body).toContain("cursor.com/agents");
    expect(ping.choices.map((c) => c.label)).toEqual([
      "blue",
      "green",
      "Type instead…",
      "Skip",
    ]);
  });
});

describe("processHumanReply steer", () => {
  it("steers a running job only for coding_instruction (not questions)", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const steers: string[] = [];
      const coder = {
        ...fakeCoder(),
        async steer({ text }: { text: string }) {
          steers.push(text);
          return { delivery: "steered" as const };
        },
      };
      await memory.saveJob({
        eventId: "1",
        status: "running",
        detail: "Build the checkout CTA",
        createdAt: new Date().toISOString(),
        ticketId: "GH-70",
        repoUrl: "https://github.com/a/b.git",
        agentId: "bc-70",
        branch: "agent/70",
      });

      const ask = await processHumanReply({
        text: "Why is the CTA using that approach?",
        source: "telegram",
        memory,
        judge: scriptedJudge(),
        notifier: notifierStub(),
        coder,
      });
      expect(ask.status).toBe("chat_reply");
      expect(steers).toHaveLength(0);

      const result = await processHumanReply({
        text: "Use the shared Button component",
        source: "telegram",
        memory,
        judge: scriptedJudge(),
        notifier: notifierStub(),
        coder,
      });

      expect(result.status).toBe("steered");
      expect(steers[0]).toContain("shared Button");
    });
  });

  it("steers when answering needs_you that already has an agentId", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const steers: string[] = [];
      const coder = {
        ...fakeCoder(),
        async steer({ text }: { text: string }) {
          steers.push(text);
          return { delivery: "steered" as const };
        },
      };
      await memory.saveJob({
        eventId: "1",
        status: "needs_you",
        detail: "Which color — blue or green?",
        createdAt: "2026-01-01T00:00:00.000Z",
        ticketId: "GH-71",
        repoUrl: "https://github.com/a/b.git",
        agentId: "bc-71",
        branch: "agent/71",
      });

      const result = await processHumanReply({
        text: "green",
        source: "telegram",
        memory,
        judge: scriptedJudge(),
        notifier: notifierStub(),
        coder,
        judgmentOverride: {
          action: "resume_coding",
          ticketId: "GH-71",
          note: "green",
          reason: "test",
        },
      });

      expect(result.status).toBe("steered");
      expect(steers[0]).toMatch(/green/i);
      expect(memory.rows.at(-1)?.status).toBe("running");
    });
  });
});

describe("chooseCoderModel", () => {
  it("maps Judge band onto allowlisted model ids", async () => {
    const judge = scriptedJudge();
    const pick = await judge.chooseCoderModel({
      text: "Fix a typo in the README",
      allowlist: {
        cheap: "composer-2",
        standard: "sonnet",
        strong: "opus",
      },
      defaultBand: "standard",
    });
    expect(pick.band).toBe("cheap");
    expect(pick.modelId).toBe("composer-2");
  });
});

describe("chooseCoderMode", () => {
  it("picks agent for clear small work and plan for heavy work", async () => {
    const judge = scriptedJudge();
    await expect(
      judge.chooseCoderMode({ text: "Fix typo in README" }),
    ).resolves.toMatchObject({ action: "agent" });
    await expect(
      judge.chooseCoderMode({
        text: "Architect a multi-step redesign with Figma",
      }),
    ).resolves.toMatchObject({ action: "plan" });
    await expect(
      judge.chooseCoderMode({
        text: "Unsure which approach — how should we tackle this?",
      }),
    ).resolves.toMatchObject({ action: "needs_you" });
  });
});
