import { describe, expect, it, vi, afterEach } from "vitest";
import { runJob } from "../src/runJob.ts";
import * as ticketOrient from "../src/ticketOrient.ts";
import {
  extractTicketUrls,
  formatOrientAsk,
  shouldSkipOrient,
} from "../src/ticketOrient.ts";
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

describe("ticketOrient helpers", () => {
  it("extracts urls and skips after settled / human answer", () => {
    expect(
      extractTicketUrls(
        "See https://figma.com/file/abc and https://jira.example/browse/X-1.",
      ),
    ).toEqual([
      "https://figma.com/file/abc",
      "https://jira.example/browse/X-1",
    ]);
    expect(shouldSkipOrient("task\n## Orient settled")).toBe(true);
    expect(shouldSkipOrient("task\n## Human answer\nok")).toBe(true);
    expect(shouldSkipOrient("plain ticket")).toBe(false);
    expect(
      formatOrientAsk({
        briefMarkdown: "Do the thing.",
        ticketPreview: "Ship CTA",
      }),
    ).toContain("## Orient");
  });
});

describe("runJob ticket orient", () => {
  it("fails open when Judge says orient but brief is empty (vitest skip)", async () => {
    await withIsolatedData(async () => {
      const result = await runJob({
        eventId: "orient-1",
        ticketId: "GH-O1",
        text: "Migrate auth — see https://example.com/spec",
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
      // Scripted judge orients on https://; vitest produceOrientBrief is empty → fail open.
      // No grill triggers on this text → codes.
      expect(result.status).toBe("pr_opened");
    });
  });

  it("sends orient brief when Manager returns markdown", async () => {
    vi.spyOn(ticketOrient, "produceOrientBrief").mockResolvedValue({
      briefMarkdown: [
        "In short: migrate auth to the new provider.",
        "",
        "### References",
        "- https://example.com/spec — Spec overview (digest).",
      ].join("\n"),
      summary: "test-orient",
    });

    await withIsolatedData(async () => {
      const notifier = notifierStub();
      const result = await runJob({
        eventId: "orient-2",
        ticketId: "GH-O2",
        text: "Migrate auth — see https://example.com/spec",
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
      expect(result.detail).toContain("## Orient");
      expect(result.detail).toMatch(/migrate auth/i);
      expect(result.detail).toContain("https://example.com/spec");
    });
  });
});
