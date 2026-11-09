/**
 * Layer 1 — ticket grill before the coder.
 */
import { describe, expect, it, vi, afterEach } from "vitest";
import { runJob } from "../src/runJob.ts";
import * as mattGrilling from "../src/mattGrilling.ts";
import {
  extractGrillQuestion,
  formatGrillAsk,
  shouldSkipGrill,
} from "../src/ticketGrill.ts";
import {
  fakeCoder,
  judgeWithNotify,
  memoryStub,
  notifierStub,
  permissiveCi,
  scriptedJudge,
  withIsolatedData,
} from "./helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ticketGrill helpers", () => {
  it("extracts an explicit question and returns null when none", () => {
    expect(
      extractGrillQuestion(
        "Ship the CTA.\nWhich color should we use — blue or green?",
      ),
    ).toMatch(/blue or green/i);
    expect(extractGrillQuestion("Ship the CTA with brand blue.")).toBeNull();
    expect(shouldSkipGrill("task\n## Human answer\ngreen")).toBe(true);
    expect(shouldSkipGrill("just a task")).toBe(false);
    expect(formatGrillAsk("Blue or green?", "Ship CTA")).toContain("## Grill");
  });
});

describe("runJob ticket grill", () => {
  it("fails open to coding when Judge asks but grill frontier is empty", async () => {
    await withIsolatedData(async () => {
      const notifier = notifierStub();
      const result = await runJob({
        eventId: "grill-1",
        ticketId: "GH-G1",
        text: "Update the checkout CTA to match the brand",
        repoUrl: "https://github.com/example/test.git",
        dailySpendUsd: 0,
        dailyCapUsd: 5,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100,
        coder: fakeCoder(),
        ci: permissiveCi,
        judge: judgeWithNotify(scriptedJudge(), () => "now"),
        memory: memoryStub(),
        notifier,
      });
      // Vitest skips live produceGrillRound → frontierEmpty → fail open.
      expect(result.status).toBe("pr_opened");
    });
  });

  it("asks with a real grill round when Manager returns questions", async () => {
    vi.spyOn(mattGrilling, "produceGrillRound").mockResolvedValue({
      frontierEmpty: false,
      roundMarkdown:
        "❓ **Q1** - Which signup CTA color — brand blue or brand green?",
      decisionsSoFar: "",
      summary: "test-round",
    });

    await withIsolatedData(async () => {
      const notifier = notifierStub();
      const result = await runJob({
        eventId: "grill-1b",
        ticketId: "GH-G1B",
        text: "Update the checkout CTA to match the brand",
        repoUrl: "https://github.com/example/test.git",
        dailySpendUsd: 0,
        dailyCapUsd: 5,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100,
        coder: fakeCoder(),
        ci: permissiveCi,
        judge: judgeWithNotify(scriptedJudge(), () => "now"),
        memory: memoryStub(),
        notifier,
      });
      expect(result.status).toBe("needs_you");
      expect(result.detail).toContain("## Grill round 1");
      expect(result.detail).toMatch(/blue or brand green/i);
      expect(notifier.titles.some((t) => /grill/i.test(t))).toBe(true);
    });
  });

  it("skips grill after a human answer and codes", async () => {
    await withIsolatedData(async () => {
      const result = await runJob({
        eventId: "grill-2",
        ticketId: "GH-G2",
        text: [
          "Update the checkout CTA to match the brand",
          "",
          "## Human answer",
          "Use brand blue; label Buy now",
        ].join("\n"),
        repoUrl: "https://github.com/example/test.git",
        dailySpendUsd: 0,
        dailyCapUsd: 5,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100,
        coder: fakeCoder(),
        ci: permissiveCi,
        judge: judgeWithNotify(scriptedJudge(), () => "silent"),
        memory: memoryStub(),
        notifier: notifierStub(),
      });
      expect(result.status).toBe("pr_opened");
    });
  });
});
