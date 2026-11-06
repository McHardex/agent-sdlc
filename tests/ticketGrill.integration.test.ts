/**
 * Layer 1 — ticket grill before the coder.
 */
import { describe, expect, it } from "vitest";
import { runJob } from "../src/runJob.ts";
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

describe("ticketGrill helpers", () => {
  it("extracts an explicit question and skips after human answer", () => {
    expect(
      extractGrillQuestion(
        "Ship the CTA.\nWhich color should we use — blue or green?",
      ),
    ).toMatch(/blue or green/i);
    expect(shouldSkipGrill("task\n## Human answer\ngreen")).toBe(true);
    expect(shouldSkipGrill("just a task")).toBe(false);
    expect(formatGrillAsk("Blue or green?", "Ship CTA")).toContain("## Grill");
  });
});

describe("runJob ticket grill", () => {
  it("asks before coding when Judge grill says ask", async () => {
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
      expect(result.status).toBe("needs_you");
      expect(result.detail).toContain("## Grill");
      expect(notifier.titles.some((t) => /decision/i.test(t))).toBe(true);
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
