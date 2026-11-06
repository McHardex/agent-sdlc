/**
 * Layer 3 hermetic stress — grill skip + plan→implement + attention why.
 * Live Cloud Agents stress is operator-driven (see CONTINUITY).
 */
import { describe, expect, it } from "vitest";
import { runJob } from "../src/runJob.ts";
import type { CloudAgentCoderPort, StartTaskResult } from "../src/ports.ts";
import type { CoderModeChoice, JudgePort } from "../src/judge.ts";
import {
  fakeCoder,
  judgeWithNotify,
  memoryStub,
  notifierStub,
  permissiveCi,
  scriptedJudge,
  withIsolatedData,
} from "./helpers.ts";

function countingPlanCoder(): {
  coder: CloudAgentCoderPort;
  calls: () => { start: number; modes: string[] };
} {
  let start = 0;
  const modes: string[] = [];
  const base = fakeCoder();
  return {
    calls: () => ({ start, modes: [...modes] }),
    coder: {
      async startTask(input) {
        start += 1;
        // Mirrors cloudAgentCoder: plan phase then implement inside startTask.
        modes.push(input.mode ?? "agent");
        if (input.mode === "plan") modes.push("implement");
        const opened = await base.startTask(input);
        return { ...opened, agentId: "bc-plan-1" } as StartTaskResult;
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

function judgePlanMode(base: JudgePort): JudgePort {
  return {
    ...base,
    chooseCoderMode: async (): Promise<CoderModeChoice> => ({
      action: "plan",
      reason: "test:plan",
    }),
  };
}

describe("brakes stress (hermetic)", () => {
  it("after human answer: skips grill, plans then implements, routes attention", async () => {
    await withIsolatedData(async () => {
      const { coder, calls } = countingPlanCoder();
      const notifier = notifierStub();
      const result = await runJob({
        eventId: "brake-1",
        ticketId: "GH-BRAKE",
        text: [
          "Update the checkout CTA to match the brand",
          "",
          "## Human answer",
          "Brand blue; label Buy now",
          "## Grill settled",
        ].join("\n"),
        repoUrl: "https://github.com/example/test.git",
        dailySpendUsd: 0,
        dailyCapUsd: 5,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100,
        coder,
        ci: permissiveCi,
        judge: judgeWithNotify(judgePlanMode(scriptedJudge()), () => "now"),
        memory: memoryStub(),
        notifier,
      });

      expect(result.status).toBe("pr_opened");
      expect(calls().modes).toEqual(["plan", "implement"]);
      expect(notifier.titles.some((t) => /pull request|ready/i.test(t))).toBe(
        true,
      );
    });
  });
});
