/**
 * Pre-PR quality gate — Verification DoD + defense followUp + retry cap.
 */
import { describe, expect, it } from "vitest";
import { runJob } from "../src/runJob.ts";
import type { CoderPort, StartTaskResult } from "../src/ports.ts";
import type { DefenseReview } from "../src/defenseReview.ts";
import {
  fakeCoder,
  fakeStartTaskResult,
  jevWithNotify,
  memoryStub,
  notifierStub,
  permissiveCi,
  scriptedJev,
  withIsolatedData,
} from "./helpers.ts";

function baseJob(overrides: {
  coder: CoderPort;
  defenseReview?: (input: {
    prUrl: string;
    task: string;
    verifyBand: "light" | "heavy";
  }) => Promise<DefenseReview>;
  fetchPrBody?: (prUrl: string) => Promise<string>;
  text?: string;
}) {
  return {
    eventId: `quality-${Date.now()}-${Math.random()}`,
    text: overrides.text ?? "AC: Add a hello helper",
    repoUrl: "https://github.com/example/test.git",
    dailySpendUsd: 0,
    dailyCapUsd: 50,
    monthlySpendUsd: 0,
    monthlyCapUsd: 500,
    ticketId: "GH-quality-1",
    skipDeliveryShape: true as const,
    coder: overrides.coder,
    ci: permissiveCi,
    jev: jevWithNotify(scriptedJev(), () => "silent"),
    memory: memoryStub(),
    notifier: notifierStub(),
    ...(overrides.defenseReview
      ? { defenseReview: overrides.defenseReview }
      : {}),
    ...(overrides.fetchPrBody ? { fetchPrBody: overrides.fetchPrBody } : {}),
  };
}

describe("quality gate — defense + retry cap", () => {
  it("followUps when defense finds issues, then ready when clean", async () => {
    await withIsolatedData(async () => {
      let defenseCalls = 0;
      const followUps: string[] = [];
      const coder: CoderPort = {
        ...fakeCoder(),
        async startTask({ task }) {
          return fakeStartTaskResult({ task, prNumber: 42 });
        },
        async followUp({ comment }) {
          followUps.push(comment);
          return { pushed: true as const };
        },
      };

      const result = await runJob(
        baseJob({
          coder,
          defenseReview: async () => {
            defenseCalls += 1;
            if (defenseCalls === 1) {
              return {
                clean: false,
                findings: ["Missing null check in hello helper"],
                summary: "needs fix",
              };
            }
            return { clean: true, findings: [], summary: "clean" };
          },
        }),
      );

      expect(result.status).toBe("pr_opened");
      expect(defenseCalls).toBe(2);
      expect(followUps.some((c) => /Defense review/i.test(c))).toBe(true);
      expect(followUps.some((c) => /Missing null check/i.test(c))).toBe(true);
    });
  });

  it("asks the human after defense keeps failing (retry cap)", async () => {
    await withIsolatedData(async () => {
      const coder: CoderPort = {
        ...fakeCoder(),
        async startTask({ task }) {
          return fakeStartTaskResult({ task, prNumber: 43 });
        },
        async followUp() {
          return { pushed: true as const };
        },
      };

      const result = await runJob(
        baseJob({
          coder,
          defenseReview: async () => ({
            clean: false,
            findings: ["Still broken"],
            summary: "dirty",
          }),
        }),
      );

      expect(result.status).toBe("needs_you");
      expect(result.detail).toMatch(/coder failed 3 times/i);
    });
  });

  it("followUps for missing Verification then passes after body refresh", async () => {
    await withIsolatedData(async () => {
      const task = "AC: Add a hello helper";
      let bodies = 0;
      const opened: StartTaskResult = {
        ...fakeStartTaskResult({ task, prNumber: 44 }),
        prBody: "## Agent verification\n- [x] Add a hello helper",
      };
      const coder: CoderPort = {
        ...fakeCoder(),
        async startTask() {
          return opened;
        },
        async followUp() {
          return { pushed: true as const };
        },
      };

      const result = await runJob(
        baseJob({
          coder,
          text: task,
          defenseReview: async () => ({
            clean: true,
            findings: [],
            summary: "clean",
          }),
          fetchPrBody: async () => {
            bodies += 1;
            return [
              "## Agent verification",
              "- [x] Add a hello helper",
              "",
              "## Verification",
              "- Band: light",
              "- Checked files: src/hello.ts",
              "- Result: matches ticket",
            ].join("\n");
          },
        }),
      );

      expect(result.status).toBe("pr_opened");
      expect(bodies).toBeGreaterThanOrEqual(1);
    });
  });
});
