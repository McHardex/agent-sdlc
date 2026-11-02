/**
 * Layer 5 — CiPort: hard pass/fail/pending, Jev on ambiguous, workspace ciMode.
 */
import { describe, expect, it } from "vitest";
import { createJudgingCi, createScriptedCi } from "../src/ci.ts";
import { describePlugs, loadPlugs } from "../src/plugs.ts";
import {
  getActiveWorkspace,
  updateWorkspace,
} from "../src/workspace.ts";
import type { CoderPort } from "../src/ports.ts";
import {
  fakeCoder,
  fakeStartTaskResult,
  hermeticRunJob,
  hermeticRunJobDefaults,
  jevWithCiJudge,
  jevWithNotify,
  memoryStub,
  notifierStub,
  scriptedJev,
  withIsolatedData,
} from "./helpers.ts";

function countingCoder() {
  let startCalls = 0;
  let followUpCalls = 0;
  const coder: CoderPort = {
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
  coder: CoderPort;
  ci: ReturnType<typeof createScriptedCi>;
  memory?: ReturnType<typeof memoryStub>;
  jev?: ReturnType<typeof scriptedJev>;
}) {
  const memory = overrides.memory ?? memoryStub();
  const jev = overrides.jev ?? scriptedJev();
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
    jev: jevWithNotify(jev, () => "silent"),
    memory,
    notifier: notifierStub(),
    ...hermeticRunJobDefaults(),
  };
}

describe("createScriptedCi + runJob", () => {
  it("recovers after hard red CI via followUp", async () => {
    await withIsolatedData(async () => {
      const { coder, counts } = countingCoder();
      const result = await hermeticRunJob(
        baseJob({
          coder,
          ci: createScriptedCi(["fail", "pass"]),
        }),
      );
      expect(result.status).toBe("pr_opened");
      expect(counts().followUpCalls).toBe(1);
    });
  });

  it("does not followUp while CI is pending", async () => {
    await withIsolatedData(async () => {
      const { coder, counts } = countingCoder();
      const result = await hermeticRunJob(
        baseJob({
          coder,
          ci: createScriptedCi(["pending", "pass"]),
        }),
      );
      expect(result.status).toBe("pr_opened");
      expect(counts().followUpCalls).toBe(0);
    });
  });

  it("exhausts retries on always-red CI", async () => {
    await withIsolatedData(async () => {
      const { coder, counts } = countingCoder();
      const result = await hermeticRunJob(
        baseJob({
          coder,
          ci: createScriptedCi(["fail", "fail", "fail"]),
        }),
      );
      expect(result.status).toBe("needs_you");
      expect(counts().followUpCalls).toBeGreaterThanOrEqual(2);
    });
  });
});

describe("createJudgingCi", () => {
  it("asks Jev only when observation is ambiguous", async () => {
    let judged = 0;
    const jev = jevWithCiJudge(scriptedJev(), () => {
      judged += 1;
      return { action: "fail", reason: "test:fail" };
    });
    const hard = createJudgingCi({
      ci: createScriptedCi(["fail"]),
      jev,
    });
    const hardObs = await hard.observePullRequest({
      prUrl: "https://github.com/a/b/pull/1",
    });
    expect(hardObs.outcome).toBe("fail");
    expect(judged).toBe(0);

    const soft = createJudgingCi({
      ci: createScriptedCi(["ambiguous_fail"]),
      jev,
    });
    const softObs = await soft.observePullRequest({
      prUrl: "https://github.com/a/b/pull/2",
    });
    expect(softObs.outcome).toBe("fail");
    expect(softObs.detail).toContain("jev:fail");
    expect(judged).toBe(1);
  });

  it("surfaces needs_you from Jev on ambiguous CI", async () => {
    await withIsolatedData(async () => {
      const jev = jevWithCiJudge(scriptedJev(), () => ({
        action: "needs_you",
        reason: "test:ask",
      }));
      const { coder, counts } = countingCoder();
      const result = await hermeticRunJob(
        baseJob({
          coder,
          ci: createJudgingCi({
            ci: createScriptedCi(["ambiguous_fail"]),
            jev,
          }),
          jev,
        }),
      );
      expect(result.status).toBe("needs_you");
      expect(counts().followUpCalls).toBe(0);
    });
  });
});

describe("workspace ciMode", () => {
  it("loadPlugs uses permissive when workspace ciMode is permissive", async () => {
    const prev = process.env.JEV_API_KEY;
    process.env.JEV_API_KEY = "test-jev";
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
        expect(summary.checks).toBe("permissive");
      });
    } finally {
      if (prev === undefined) delete process.env.JEV_API_KEY;
      else process.env.JEV_API_KEY = prev;
    }
  });
});

describe("fakeCoder smoke", () => {
  it("permissive path opens a PR", async () => {
    await withIsolatedData(async () => {
      const result = await hermeticRunJob(
        baseJob({
          coder: fakeCoder(),
          ci: createScriptedCi(["pass"]),
        }),
      );
      expect(result.status).toBe("pr_opened");
    });
  });
});
