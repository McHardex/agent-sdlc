/**
 * Post-PR Manager LLM quality gate — Verification + PR Readiness Check + quality-gate followUp + retry cap.
 * (Pre-PR Matt Spec+Standards is the in-agent verifyContract brief phase — separate.)
 */
import { describe, expect, it } from "vitest";
import { runJob } from "../src/runJob.ts";
import type { CloudAgentCoderPort, StartTaskResult } from "../src/ports.ts";
import type { QualityGateReview } from "../src/qualityGate.ts";
import {
  fakeCoder,
  fakePrBody,
  fakeStartTaskResult,
  judgeWithNotify,
  memoryStub,
  notifierStub,
  permissiveCi,
  scriptedJudge,
  withIsolatedData,
} from "./helpers.ts";

function baseJob(overrides: {
  coder: CloudAgentCoderPort;
  qualityGate?: (input: {
    prUrl: string;
    task: string;
    verifyBand: "light" | "heavy";
  }) => Promise<QualityGateReview>;
  fetchPrBody?: (prUrl: string) => Promise<string>;
  text?: string;
}) {
  return {
    eventId: `quality-${Date.now()}-${Math.random()}`,
    text: overrides.text ?? "Fix typo in docs/README.md wording",
    repoUrl: "https://github.com/example/test.git",
    dailySpendUsd: 0,
    dailyCapUsd: 50,
    monthlySpendUsd: 0,
    monthlyCapUsd: 500,
    ticketId: "GH-quality-1",
    skipDeliveryShape: true as const,
    coder: overrides.coder,
    ci: permissiveCi,
    judge: judgeWithNotify(scriptedJudge(), () => "silent"),
    memory: memoryStub(),
    notifier: notifierStub(),
    ...(overrides.qualityGate ? { qualityGate: overrides.qualityGate } : {}),
    ...(overrides.fetchPrBody ? { fetchPrBody: overrides.fetchPrBody } : {}),
  };
}

describe("quality gate — findings + retry cap", () => {
  it("followUps when quality gate finds issues, then ready when clean", async () => {
    await withIsolatedData(async () => {
      let gateCalls = 0;
      const followUps: string[] = [];
      const coder: CloudAgentCoderPort = {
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
          qualityGate: async () => {
            gateCalls += 1;
            if (gateCalls === 1) {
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
      expect(gateCalls).toBe(2);
      expect(followUps.some((c) => /Post-PR quality gate/i.test(c))).toBe(true);
      expect(followUps.some((c) => /Missing null check/i.test(c))).toBe(true);
    });
  });

  it(
    "asks the human after quality gate keeps failing (retry cap)",
    async () => {
      await withIsolatedData(async () => {
        const coder: CloudAgentCoderPort = {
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
            qualityGate: async () => ({
              clean: false,
              findings: ["Still broken"],
              summary: "dirty",
            }),
          }),
        );

        expect(result.status).toBe("needs_you");
        expect(result.detail).toMatch(/3 review-fix rounds/i);
      });
    },
    20_000,
  );

  it("followUps for missing Verification then passes after body refresh", async () => {
    await withIsolatedData(async () => {
      const task = "Fix typo in docs/README.md wording";
      let bodies = 0;
      const opened: StartTaskResult = {
        ...fakeStartTaskResult({ task, prNumber: 44 }),
        prBody: "## Agent verification\n- [x] Add a hello helper",
      };
      const coder: CloudAgentCoderPort = {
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
          qualityGate: async () => ({
            clean: true,
            findings: [],
            summary: "clean",
          }),
          fetchPrBody: async () => {
            bodies += 1;
            return fakePrBody(task);
          },
        }),
      );

      expect(result.status).toBe("pr_opened");
      expect(bodies).toBeGreaterThanOrEqual(1);
    });
  });
});
