/**
 * Plan-vs-implement mode ask — preserve ticket, honor human answer.
 */
import { describe, expect, it } from "vitest";
import { runJob } from "../src/runJob.ts";
import { processHumanReply } from "../src/processHumanReply.ts";
import {
  DEFAULT_MODE_QUESTION,
  formatModeAsk,
} from "../src/coderMode.ts";
import type { CoderModeChoice, JevPort } from "../src/jev.ts";
import type { CoderPort, StartTaskResult } from "../src/ports.ts";
import {
  fakeCoder,
  jevWithNotify,
  memoryStub,
  notifierStub,
  permissiveCi,
  scriptedJev,
  withIsolatedData,
} from "./helpers.ts";

function jevModeNeedsYou(base: JevPort): JevPort {
  return {
    ...base,
    chooseCoderMode: async (): Promise<CoderModeChoice> => ({
      action: "needs_you",
      reason: "test:mode-ask",
      note: DEFAULT_MODE_QUESTION,
    }),
  };
}

function countingModeCoder(): {
  coder: CoderPort;
  calls: () => { modes: string[]; tasks: string[] };
} {
  const modes: string[] = [];
  const tasks: string[] = [];
  const base = fakeCoder();
  return {
    calls: () => ({ modes: [...modes], tasks: [...tasks] }),
    coder: {
      async startTask(input) {
        modes.push(input.mode ?? "agent");
        tasks.push(input.task);
        const opened = await base.startTask(input);
        return { ...opened, agentId: "bc-mode-1" } as StartTaskResult;
      },
      async followUp(input) {
        return base.followUp(input);
      },
      async steer(input) {
        return base.steer?.(input) ?? { delivery: "steered" as const };
      },
    },
  };
}

describe("coder mode needs_you", () => {
  it("asks with the original ticket preserved under Ticket:", async () => {
    await withIsolatedData(async () => {
      const ticket = [
        "GH-MODE: ## Task",
        "Add a STATUS.md note that the operator chose agent mode.",
      ].join("\n");
      const result = await runJob({
        eventId: "mode-1",
        ticketId: "GH-MODE",
        text: ticket,
        repoUrl: "https://github.com/example/test.git",
        dailySpendUsd: 0,
        dailyCapUsd: 5,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100,
        coder: fakeCoder(),
        ci: permissiveCi,
        jev: jevWithNotify(jevModeNeedsYou(scriptedJev()), () => "now"),
        memory: memoryStub(),
        notifier: notifierStub(),
      });
      expect(result.status).toBe("needs_you");
      expect(result.detail).toContain("## Mode");
      expect(result.detail).toContain(ticket);
      expect(result.detail).toContain("Ticket:");
    });
  });

  it("on Implement: codes in agent mode with the original ticket, no re-ask", async () => {
    await withIsolatedData(async () => {
      const { coder, calls } = countingModeCoder();
      const ticket = "GH-MODE2: Fix the typo in README homepage title line.";
      const result = await runJob({
        eventId: "mode-2",
        ticketId: "GH-MODE2",
        text: [
          ticket,
          "",
          "## Human answer",
          "Implement",
          "## Mode settled",
        ].join("\n"),
        repoUrl: "https://github.com/example/test.git",
        dailySpendUsd: 0,
        dailyCapUsd: 5,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100,
        coder,
        ci: permissiveCi,
        // Would re-ask forever without human-answer short-circuit.
        jev: jevWithNotify(jevModeNeedsYou(scriptedJev()), () => "now"),
        memory: memoryStub(),
        notifier: notifierStub(),
      });
      expect(result.status).toBe("pr_opened");
      expect(calls().modes).toEqual(["agent"]);
      expect(calls().tasks[0]).toContain(ticket);
      expect(calls().tasks[0]).toMatch(/## Human answer[\s\S]*Implement/);
    });
  });

  it("processHumanReply restores Ticket: body and marks mode settled", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const ticket = [
        "GH-MODE3: ## Task",
        "Document the default notifier in USAGE.md.",
        "",
        "## Acceptance",
        "- Docs name console vs Telegram",
      ].join("\n");
      const ask = formatModeAsk(DEFAULT_MODE_QUESTION, ticket);
      await memory.saveJob({
        eventId: "mode-ny",
        status: "needs_you",
        detail: ask,
        createdAt: new Date().toISOString(),
        ticketId: "GH-MODE3",
        repoUrl: "https://github.com/example/test.git",
      });

      const sent: Array<{ name: string; data: Record<string, unknown> }> = [];
      const result = await processHumanReply({
        text: "Implement",
        source: "test",
        memory,
        jev: scriptedJev(),
        notifier: notifierStub(),
        send: async (events) => {
          const list = Array.isArray(events) ? events : [events];
          for (const event of list) {
            sent.push(event as { name: string; data: Record<string, unknown> });
          }
          return {};
        },
      });

      expect(result.status).toBe("resumed");
      expect(sent).toHaveLength(1);
      const codingText = String(sent[0]!.data.text);
      expect(codingText.startsWith(ticket)).toBe(true);
      expect(codingText).toContain("## Acceptance");
      expect(codingText).toContain("## Human answer");
      expect(codingText).toContain("Implement");
      expect(codingText).toContain("## Mode settled");
      expect(codingText).not.toContain("## Mode\n");
    });
  });

  it("grill resume prefers fuller queued brief over Ticket: preview", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const fullTicket = [
        "GH-GRILL: ## Task",
        "Update the checkout CTA to match the brand.",
        "Prefer one clear product decision before coding.",
        "",
        "## Acceptance",
        "- CTA decision recorded",
        "- Fixes #23",
      ].join("\n");
      const shortPreview = fullTicket.replace(/\s+/g, " ").slice(0, 240);
      await memory.saveJob({
        eventId: "grill-q",
        status: "queued",
        detail: fullTicket,
        createdAt: "2026-01-01T00:00:00.000Z",
        ticketId: "GH-GRILL",
        repoUrl: "https://github.com/example/test.git",
      });
      await memory.saveJob({
        eventId: "grill-ny",
        status: "needs_you",
        detail: ["## Grill", "Blue or green?", "", "Ticket:", shortPreview].join(
          "\n",
        ),
        createdAt: "2026-01-01T00:01:00.000Z",
        ticketId: "GH-GRILL",
        repoUrl: "https://github.com/example/test.git",
      });

      const sent: Array<{ name: string; data: Record<string, unknown> }> = [];
      const result = await processHumanReply({
        text: "Brand blue; label Buy now",
        source: "test",
        memory,
        jev: scriptedJev(),
        notifier: notifierStub(),
        send: async (events) => {
          const list = Array.isArray(events) ? events : [events];
          for (const event of list) {
            sent.push(event as { name: string; data: Record<string, unknown> });
          }
          return {};
        },
      });

      expect(result.status).toBe("resumed");
      const codingText = String(sent[0]!.data.text);
      expect(codingText).toContain("## Acceptance");
      expect(codingText).toContain("Fixes #23");
      expect(codingText).toContain("## Grill settled");
    });
  });
});
