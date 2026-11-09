/**
 * Layer 5 — CiPort: hard pass/fail/pending, Judge on ambiguous, workspace ciMode.
 */
import { describe, expect, it } from "vitest";
import { createJudgingCi, createScriptedCi } from "../src/ci.ts";
import { describePlugs, loadPlugs } from "../src/plugs.ts";
import { runJob } from "../src/runJob.ts";
import {
  getActiveWorkspace,
  updateWorkspace,
} from "../src/workspace.ts";
import type { CloudAgentCoderPort } from "../src/ports.ts";
import {
  fakeCoder,
  fakeStartTaskResult,
  judgeWithCiJudge,
  judgeWithNotify,
  memoryStub,
  notifierStub,
  scriptedJudge,
  withIsolatedData,
} from "./helpers.ts";

function countingCoder() {
  let startCalls = 0;
  let followUpCalls = 0;
  const coder: CloudAgentCoderPort = {
    async startTask({ task }) {
      startCalls += 1;
      return fakeStartTaskResult({ task, prNumber: startCalls });
    },
    async followUp() {
      followUpCalls += 1;
      return { pushed: true as const };
    },
    async steer() {
      return { delivery: "steered" as const };
    },
  };
  return {
    coder,
    counts: () => ({ startCalls, followUpCalls }),
  };
}

function baseJob(overrides: {
  coder: CloudAgentCoderPort;
  ci: ReturnType<typeof createScriptedCi>;
  memory?: ReturnType<typeof memoryStub>;
  judge?: ReturnType<typeof scriptedJudge>;
}) {
  const memory = overrides.memory ?? memoryStub();
  const judge = overrides.judge ?? scriptedJudge();
  return {
    eventId: `ci-${Date.now()}-${Math.random()}`,
    ticketId: `CI-${Date.now()}`,
    text: "fix the homepage title",
    repoUrl: "https://github.com/example/test.git",
    dailySpendUsd: 0,
    dailyCapUsd: 5,
    monthlySpendUsd: 0,
    monthlyCapUsd: 100,
    coder: overrides.coder,
    ci: overrides.ci,
    judge: judgeWithNotify(judge, () => "silent"),
    memory,
    notifier: notifierStub(),
  };
}

describe("createScriptedCi + runJob", () => {
  it("recovers after hard red CI via followUp", async () => {
    await withIsolatedData(async () => {
      const { coder, counts } = countingCoder();
      const result = await runJob(
        baseJob({
          coder,
          ci: createScriptedCi(["fail", "pass"]),
        }),
      );
      expect(result.status).toBe("pr_opened");
      expect(counts().followUpCalls).toBe(1);
    });
  });

  it(
    "does not followUp while CI is pending",
    async () => {
      await withIsolatedData(async () => {
        const { coder, counts } = countingCoder();
        const result = await runJob(
          baseJob({
            coder,
            ci: createScriptedCi(["pending", "pass"]),
          }),
        );
        expect(result.status).toBe("pr_opened");
        expect(counts().followUpCalls).toBe(0);
      });
    },
    20_000,
  );

  it(
    "exhausts retries on always-red CI",
    async () => {
      await withIsolatedData(async () => {
        const { coder, counts } = countingCoder();
        const result = await runJob(
          baseJob({
            coder,
            ci: createScriptedCi(["fail", "fail", "fail"]),
          }),
        );
        expect(result.status).toBe("needs_you");
        expect(counts().followUpCalls).toBeGreaterThanOrEqual(2);
      });
    },
    20_000,
  );
});

describe("createJudgingCi", () => {
  it("asks Judge only when observation is ambiguous", async () => {
    let judged = 0;
    const judge = judgeWithCiJudge(scriptedJudge(), () => {
      judged += 1;
      return { action: "fail", reason: "test:fail" };
    });
    const hard = createJudgingCi({
      ci: createScriptedCi(["fail"]),
      judge,
    });
    const hardObs = await hard.observePullRequest({
      prUrl: "https://github.com/a/b/pull/1",
    });
    expect(hardObs.outcome).toBe("fail");
    expect(judged).toBe(0);

    const soft = createJudgingCi({
      ci: createScriptedCi(["ambiguous_fail"]), judge,
    });
    const softObs = await soft.observePullRequest({
      prUrl: "https://github.com/a/b/pull/2",
    });
    expect(softObs.outcome).toBe("fail");
    expect(softObs.detail).toContain( "judge:fail");
    expect(judged).toBe(1);
  });

  it("surfaces needs_you from Judge on ambiguous CI", async () => {
    await withIsolatedData(async () => {
      const judge = judgeWithCiJudge(scriptedJudge(), () => ({
        action: "needs_you",
        reason: "test:ask",
      }));
      const { coder, counts } = countingCoder();
      const result = await runJob(
        baseJob({
          coder,
          ci: createJudgingCi({
            ci: createScriptedCi(["ambiguous_fail"]), judge,
          }), judge,
        }),
      );
      expect(result.status).toBe("needs_you");
      expect(counts().followUpCalls).toBe(0);
    });
  });
});

describe("workspace ciMode", () => {
  it("loadPlugs uses permissive when workspace ciMode is permissive", async () => {
    const prevJudge = process.env.JUDGE_API_KEY;
    const prevTracker = process.env.TRACKER;
    process.env.JUDGE_API_KEY = "test-judge";
    process.env.TRACKER = "none";
    try {
      await withIsolatedData(async () => {
        const ws = await getActiveWorkspace();
        await updateWorkspace(ws.id, { ciMode: "permissive" });

        const plugs = await loadPlugs();
        const obs = await plugs.ci.observePullRequest({
          prUrl: "https://github.com/a/b/pull/9",
        });
        expect(obs.outcome).toBe("pass");
        expect(obs.detail).toMatch(/not configured|allowing/i);

        const summary = await describePlugs();
        expect(summary.checks).toMatch(/don’t wait on CI/i);
      });
    } finally {
      if (prevJudge === undefined) delete process.env.JUDGE_API_KEY;
      else process.env.JUDGE_API_KEY = prevJudge;
      if (prevTracker === undefined) delete process.env.TRACKER;
      else process.env.TRACKER = prevTracker;
    }
  });
});

describe("fakeCoder smoke", () => {
  it("permissive path opens a PR", async () => {
    await withIsolatedData(async () => {
      const result = await runJob(
        baseJob({
          coder: fakeCoder(),
          ci: createScriptedCi(["pass"]),
        }),
      );
      expect(result.status).toBe("pr_opened");
    });
  });
});
