/**
 * Hermetic stacked-PR stress — gate, hold upper layers, promote on CI green.
 * Live Cloud Agent stacking remains operator-driven; this locks the manager path.
 */
import { describe, expect, it } from "vitest";
import { runJob } from "../src/runJob.ts";
import { syncStackedPrsAfterReconcile } from "../src/promoteStackedPrs.ts";
import { loadStackedPrManifest, saveStackedPrManifest } from "../src/stackedPrs.ts";
import { plannedToStackedPrLayers } from "../src/stackedPrPlanner.ts";
import type { CloudAgentCoderPort, StartTaskResult } from "../src/ports.ts";
import type { JudgePort } from "../src/judge.ts";
import {
  createScriptedCi,
  fakePrBody,
  fakeStartTaskResult,
  judgeWithNotify,
  memoryStub,
  notifierStub,
  permissiveCi,
  scriptedJudge,
  scriptedStackPlanner,
  withIsolatedData,
} from "./helpers.ts";

const hermeticFetchPrBody = async () => fakePrBody(MULTI);

const MULTI = [
  "Add database schema and API contracts for signup,",
  "then wire the frontend form and adapters on top.",
  "Phase 1 foundation first; phase 2 UI after CI is green.",
].join(" ");

function countingCoder(): {
  coder: CloudAgentCoderPort;
  starts: () => Array<{
    task: string;
    startingRef?: string;
    preferAgentId?: string;
  }>;
  followUps: () => Array<{ comment: string; branch: string; agentId?: string }>;
} {
  const starts: Array<{
    task: string;
    startingRef?: string;
    preferAgentId?: string;
  }> = [];
  const followUps: Array<{ comment: string; branch: string; agentId?: string }> =
    [];
  return {
    starts: () => [...starts],
    followUps: () => [...followUps],
    coder: {
      async startTask(input) {
        starts.push({
          task: input.task,
          ...(input.startingRef ? { startingRef: input.startingRef } : {}),
          ...(input.preferAgentId
            ? { preferAgentId: input.preferAgentId }
            : {}),
        });
        const layerMatch = input.task.match(/Layer (\d+) of/i);
        const layer = layerMatch ? Number(layerMatch[1]) : starts.length;
        const nn = String(layer).padStart(2, "0");
        return {
          ...fakeStartTaskResult({
            task: input.task,
            prNumber: 50 + layer,
            branch: `cursor/gh-stack-stress-s${nn}`,
          }),
          agentId: `bc-s-${layer}`,
          agentUrl: `https://cursor.com/agents/bc-s-${layer}`,
        } as StartTaskResult;
      },
      async followUp(input) {
        followUps.push({
          comment: input.comment,
          branch: input.branch,
          ...(input.agentId ? { agentId: input.agentId } : {}),
        });
        const layerMatch = input.comment.match(/Layer (\d+) of/i);
        const layer = layerMatch ? Number(layerMatch[1]) : followUps.length;
        const nn = String(layer).padStart(2, "0");
        return {
          pushed: true as const,
          prUrl: `https://github.com/example/test/pull/${50 + layer}`,
          branch: `cursor/gh-stack-stress-s${nn}`,
        };
      },
      async steer() {
        return { delivery: "steered" as const };
      },
    },
  };
}

function judgeStacked(base: JudgePort): JudgePort {
  return {
    ...base,
    chooseDeliveryShape: async () => ({
      action: "stacked",
      reason: "test:stacked",
    }),
  };
}

describe("stacked PR stress (hermetic)", () => {
  it("keeps tiny tickets as a single PR", async () => {
    await withIsolatedData(async () => {
      const { coder, starts } = countingCoder();
      const result = await runJob({
        eventId: "st-tiny",
        ticketId: "GH-ST-TINY",
        text: "Fix typo in README title",
        repoUrl: "https://github.com/example/test.git",
        dailySpendUsd: 0,
        dailyCapUsd: 5,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100,
        coder,
        ci: permissiveCi,
        judge: judgeWithNotify(scriptedJudge(), () => "silent"),
        memory: memoryStub(),
        notifier: notifierStub(),
        fetchPrBody: hermeticFetchPrBody,
        stackedPrPlanner: scriptedStackPlanner([
          {
            title: "One shot",
            scope: "typo",
            acceptance: "fixed",
          },
        ]),
      });
      expect(result.status).toBe("pr_opened");
      expect(starts()).toHaveLength(1);
      expect(await loadStackedPrManifest("GH-ST-TINY")).toBeNull();
    });
  });

  it("codes layer 1 only while CI is pending", async () => {
    await withIsolatedData(async () => {
      const { coder, starts } = countingCoder();
      const result = await runJob({
        eventId: "st-pend",
        ticketId: "GH-ST-PEND",
        text: MULTI,
        repoUrl: "https://github.com/example/test.git",
        dailySpendUsd: 0,
        dailyCapUsd: 5,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100,
        coder,
        ci: createScriptedCi(["pending"]),
        judge: judgeWithNotify(judgeStacked(scriptedJudge()), () => "silent"),
        memory: memoryStub(),
        notifier: notifierStub(),
        stackedPrPlanner: scriptedStackPlanner(),
        fetchPrBody: hermeticFetchPrBody,
      });
      expect(result.status).toBe("pr_opened");
      expect(starts()).toHaveLength(1);
      expect(starts()[0]?.task).toMatch(/Layer 1 of/i);
      expect(starts()[0]?.task).toMatch(/s01/);

      const stack = await loadStackedPrManifest("GH-ST-PEND");
      expect(stack?.layers.length).toBeGreaterThanOrEqual(2);
      expect(stack?.layers[0]?.status).toBe("pr_opened");
      expect(stack?.layers.slice(1).every((l) => l.status === "planned")).toBe(
        true,
      );
    });
  });

  it("promotes layer 2 when layer 1 CI is green", async () => {
    await withIsolatedData(async () => {
      const { coder, starts, followUps } = countingCoder();
      const result = await runJob({
        eventId: "st-promote",
        ticketId: "GH-ST-PROMOTE",
        text: MULTI,
        repoUrl: "https://github.com/example/test.git",
        dailySpendUsd: 0,
        dailyCapUsd: 5,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100,
        coder,
        ci: permissiveCi,
        judge: judgeWithNotify(judgeStacked(scriptedJudge()), () => "silent"),
        memory: memoryStub(),
        notifier: notifierStub(),
        stackedPrPlanner: scriptedStackPlanner(),
        fetchPrBody: hermeticFetchPrBody,
      });
      expect(result.status).toBe("pr_opened");
      expect(starts().length).toBe(2);
      expect(starts()[0]?.task).toMatch(/Layer 1 of/i);
      expect(starts()[1]?.preferAgentId).toBe("bc-s-1");
      expect(starts()[1]?.task).toMatch(/Layer 2 of/i);
      expect(starts()[1]?.startingRef).toBe("cursor/gh-stack-stress-s01");

      const stack = await loadStackedPrManifest("GH-ST-PROMOTE");
      expect(stack?.layers[0]?.status).toBe("ci_green");
      expect(["ci_green", "pr_opened", "coding"]).toContain(
        stack?.layers[1]?.status,
      );
    });
  });

  it("waits (abandoned) when stack planner is down — no fake layers", async () => {
    await withIsolatedData(async () => {
      const { coder, starts } = countingCoder();
      const result = await runJob({
        eventId: "st-ask-down",
        ticketId: "GH-ST-DOWN",
        text: MULTI,
        repoUrl: "https://github.com/example/test.git",
        dailySpendUsd: 0,
        dailyCapUsd: 5,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100,
        coder,
        ci: permissiveCi,
        judge: judgeWithNotify(judgeStacked(scriptedJudge()), () => "now"),
        memory: memoryStub(),
        notifier: notifierStub(),
        stackedPrPlanner: {
          async plan() {
            throw new Error("ask unavailable (simulated)");
          },
        },
      });
      expect(result.status).toBe("abandoned");
      expect(starts()).toHaveLength(0);
      expect(await loadStackedPrManifest("GH-ST-DOWN")).toBeNull();
    });
  });

  it("promotes via reconcile when an open tip turns CI green", async () => {
    await withIsolatedData(async () => {
      const layers = plannedToStackedPrLayers([
        {
          title: "Foundation",
          scope: "schema",
          acceptance: "green",
        },
        {
          title: "UI",
          scope: "form",
          acceptance: "usable",
          dependsOn: "layer 1",
        },
      ]);
      layers[0]!.status = "pr_opened";
      layers[0]!.prUrl = "https://github.com/example/test/pull/77";
      layers[0]!.branch = "cursor/gh-st-recon-s01";
      await saveStackedPrManifest({
        ticketId: "GH-ST-RECON",
        createdAt: "2026-11-02T00:00:00.000Z",
        updatedAt: "2026-11-02T00:00:00.000Z",
        sourceText: MULTI,
        repoUrl: "https://github.com/example/test.git",
        reason: "test:recon",
        layers,
      });

      const { coder, starts } = countingCoder();
      await syncStackedPrsAfterReconcile({
        closedPrUrls: [],
        judge: judgeWithNotify(scriptedJudge(), () => "silent"),
        coder,
        ci: permissiveCi,
        memory: memoryStub(),
        notifier: notifierStub(),
      });

      expect(starts()).toHaveLength(1);
      expect(starts()[0]?.startingRef).toBe("cursor/gh-st-recon-s01");
      const stack = await loadStackedPrManifest("GH-ST-RECON");
      expect(stack?.layers[0]?.status).toBe("ci_green");
    });
  });
});
