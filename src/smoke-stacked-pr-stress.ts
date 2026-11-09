/**
 * Stacked-PR stress — hermetic runJob lifecycle (no Cloud Agent spend).
 * Covers: single vs stack gate, layer-1-only under pending CI, promote on green,
 * pending→pass promotes in-process (no Ticket Intake poll), reconcile promote safety net,
 * brief/GUI labels. Optional live Judge / Manager LLM when keys exist.
 *
 * Run: npx tsx src/smoke-stacked-pr-stress.ts
 */
import "dotenv/config";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runJob } from "./runJob.ts";
import { syncStackedPrsAfterReconcile } from "./promoteStackedPrs.ts";
import { planStackedPrLayers, plannedToStackedPrLayers } from "./stackedPrPlanner.ts";
import { loadStackedPrManifest, saveStackedPrManifest, stackedPrPositionLabel } from "./stackedPrs.ts";
import { formatStackedPrLayerTask } from "./stackedPrBrief.ts";
import { canUseTypeSafeJudge, createTypeSafeJudge } from "./typeSafeJudge.ts";
import { canUseManagerLlm } from "./managerLlm.ts";
import { ensureDefaultWorkspace } from "./workspace.ts";
import type { CloudAgentCoderPort, StartTaskResult } from "./ports.ts";
import type { JudgePort } from "./judge.ts";
import { createScriptedCi, permissiveCi } from "./ci.ts";
import {
  fakeStartTaskResult,
  judgeWithNotify,
  memoryStub,
  notifierStub,
  scriptedJudge,
} from "../tests/helpers.ts";

type StartCall = {
  task: string;
  startingRef?: string;
  mode?: string;
};

type CaseResult = { id: string; ok: boolean; detail: string };

const MULTI = [
  "Add database schema and API contracts for signup,",
  "then wire the frontend form and adapters on top.",
  "Phase 1 foundation first; phase 2 UI after CI is green.",
].join(" ");

const TINY = "Fix typo in README title";

function countingCoder(): {
  coder: CloudAgentCoderPort;
  starts: () => StartCall[];
} {
  const starts: StartCall[] = [];
  return {
    starts: () => [...starts],
    coder: {
      async startTask(input) {
        starts.push({
          task: input.task,
          ...(input.startingRef ? { startingRef: input.startingRef } : {}),
          ...(input.mode ? { mode: input.mode } : {}),
        });
        const layerMatch = input.task.match(/Layer (\d+) of/i);
        const layer = layerMatch ? Number(layerMatch[1]) : starts.length;
        const nn = String(layer).padStart(2, "0");
        return {
          ...fakeStartTaskResult({
            task: input.task,
            prNumber: 100 + layer,
            branch: `cursor/gh-stress-signup-s${nn}`,
          }),
          agentId: `bc-stack-${layer}`,
          agentUrl: `https://cursor.com/agents/bc-stack-${layer}`,
        } as StartTaskResult;
      },
      async followUp() {
        return { pushed: true as const };
      },
      async steer() {
        return { delivery: "steered" as const };
      },
    },
  };
}

function judgeForceShape(
  base: JudgePort,
  action: "single_pr" | "stacked",
): JudgePort {
  return {
    ...base,
    chooseDeliveryShape: async () => ({
      action,
      reason: `stress:${action}`,
    }),
  };
}

async function withIsolated<T>(fn: () => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), "agent-sdlc-stack-stress-"));
  const prev = process.env.AGENT_SDLC_DATA_DIR;
  process.env.AGENT_SDLC_DATA_DIR = dir;
  try {
    await ensureDefaultWorkspace();
    return await fn();
  } finally {
    if (prev === undefined) delete process.env.AGENT_SDLC_DATA_DIR;
    else process.env.AGENT_SDLC_DATA_DIR = prev;
    await rm(dir, { recursive: true, force: true });
  }
}

async function caseTinySingle(): Promise<CaseResult> {
  return withIsolated(async () => {
    const { coder, starts } = countingCoder();
    const result = await runJob({
      eventId: "stack-stress-tiny",
      ticketId: "GH-STRESS-TINY",
      text: TINY,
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
    });
    const stack = await loadStackedPrManifest("GH-STRESS-TINY");
    const ok =
      result.status === "pr_opened" &&
      starts().length === 1 &&
      stack === null &&
      !/Layer \d+ of/i.test(starts()[0]?.task ?? "");
    return {
      id: "tiny-single",
      ok,
      detail: `status=${result.status} starts=${starts().length} stack=${stack ? "yes" : "no"}`,
    };
  });
}

async function casePendingHoldsUpper(): Promise<CaseResult> {
  return withIsolated(async () => {
    const { coder, starts } = countingCoder();
    const result = await runJob({
      eventId: "stack-stress-pending",
      ticketId: "GH-STRESS-PEND",
      text: MULTI,
      repoUrl: "https://github.com/example/test.git",
      dailySpendUsd: 0,
      dailyCapUsd: 5,
      monthlySpendUsd: 0,
      monthlyCapUsd: 100,
      coder,
      ci: createScriptedCi(["pending"]),
      judge: judgeWithNotify(judgeForceShape(scriptedJudge(), "stacked"), () => "silent"),
      memory: memoryStub(),
      notifier: notifierStub(),
    });
    const stack = await loadStackedPrManifest("GH-STRESS-PEND");
    const l1 = stack?.layers[0];
    const upperPlanned = stack?.layers
      .slice(1)
      .every((l) => l.status === "planned");
    const briefOk =
      /Layer 1 of/i.test(starts()[0]?.task ?? "") &&
      /s01/.test(starts()[0]?.task ?? "");
    const ok =
      result.status === "pr_opened" &&
      starts().length === 1 &&
      (stack?.layers.length ?? 0) >= 2 &&
      l1?.status === "pr_opened" &&
      Boolean(upperPlanned) &&
      briefOk;
    return {
      id: "pending-holds-upper",
      ok,
      detail: `status=${result.status} starts=${starts().length} layers=${stack?.layers.map((l) => l.status).join(",") ?? "none"}`,
    };
  });
}

async function casePromoteOnGreen(): Promise<CaseResult> {
  return withIsolated(async () => {
    const { coder, starts } = countingCoder();
    const result = await runJob({
      eventId: "stack-stress-promote",
      ticketId: "GH-STRESS-PROMOTE",
      text: MULTI,
      repoUrl: "https://github.com/example/test.git",
      dailySpendUsd: 0,
      dailyCapUsd: 5,
      monthlySpendUsd: 0,
      monthlyCapUsd: 100,
      coder,
      ci: permissiveCi,
      judge: judgeWithNotify(judgeForceShape(scriptedJudge(), "stacked"), () => "silent"),
      memory: memoryStub(),
      notifier: notifierStub(),
    });
    const stack = await loadStackedPrManifest("GH-STRESS-PROMOTE");
    const calls = starts();
    const l2 = calls[1];
    const ok =
      result.status === "pr_opened" &&
      calls.length >= 2 &&
      (stack?.layers.length ?? 0) >= 2 &&
      stack!.layers[0]!.status === "ci_green" &&
      ["ci_green", "pr_opened"].includes(stack!.layers[1]!.status) &&
      /Layer 2 of/i.test(l2?.task ?? "") &&
      /s02/.test(l2?.task ?? "") &&
      l2?.startingRef === "cursor/gh-stress-signup-s01" &&
      /previous stack layer/i.test(l2?.task ?? "") &&
      /## Grill settled/i.test(l2?.task ?? "");
    return {
      id: "promote-on-green",
      ok,
      detail: `status=${result.status} starts=${calls.length} layers=${stack?.layers.map((l) => `${l.index}:${l.status}`).join(",") ?? "none"} ref=${l2?.startingRef ?? "none"}`,
    };
  });
}

async function casePendingThenPromoteInProcess(): Promise<CaseResult> {
  return withIsolated(async () => {
    const { coder, starts } = countingCoder();
    const result = await runJob({
      eventId: "stack-stress-wait-ci",
      ticketId: "GH-STRESS-WAIT",
      text: MULTI,
      repoUrl: "https://github.com/example/test.git",
      dailySpendUsd: 0,
      dailyCapUsd: 5,
      monthlySpendUsd: 0,
      monthlyCapUsd: 100,
      coder,
      ci: createScriptedCi(["pending", "pass"]),
      judge: judgeWithNotify(judgeForceShape(scriptedJudge(), "stacked"), () => "silent"),
      memory: memoryStub(),
      notifier: notifierStub(),
      // Force in-process wait (even on example.com) — proves no cron needed.
      stackedPrCiWait: { attempts: 3, delayMs: 0 },
    });
    const stack = await loadStackedPrManifest("GH-STRESS-WAIT");
    const calls = starts();
    const ok =
      result.status === "pr_opened" &&
      calls.length >= 2 &&
      stack?.layers[0]?.status === "ci_green" &&
      /Layer 2 of/i.test(calls[1]?.task ?? "") &&
      calls[1]?.startingRef === "cursor/gh-stress-signup-s01";
    return {
      id: "pending-then-promote-in-process",
      ok,
      detail: `status=${result.status} starts=${calls.length} layers=${stack?.layers.map((l) => `${l.index}:${l.status}`).join(",") ?? "none"}`,
    };
  });
}

async function caseReconcilePromote(): Promise<CaseResult> {
  return withIsolated(async () => {
    const layers = plannedToStackedPrLayers([
      {
        title: "Foundation",
        scope: "schema + API",
        acceptance: "CI green",
      },
      {
        title: "UI",
        scope: "frontend form",
        acceptance: "usable",
        dependsOn: "layer 1",
      },
    ]);
    layers[0]!.status = "pr_opened";
    layers[0]!.prUrl = "https://github.com/example/test/pull/201";
    layers[0]!.branch = "cursor/gh-stress-recon-s01";
    await saveStackedPrManifest({
      ticketId: "GH-STRESS-RECON",
      createdAt: "2026-11-02T00:00:00.000Z",
      updatedAt: "2026-11-02T00:00:00.000Z",
      sourceText: MULTI,
      repoUrl: "https://github.com/example/test.git",
      reason: "stress:reconcile",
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

    const stack = await loadStackedPrManifest("GH-STRESS-RECON");
    const calls = starts();
    const ok =
      stack?.layers[0]?.status === "ci_green" &&
      calls.length === 1 &&
      /Layer 2 of/i.test(calls[0]?.task ?? "") &&
      calls[0]?.startingRef === "cursor/gh-stress-recon-s01";
    return {
      id: "reconcile-promote",
      ok,
      detail: `starts=${calls.length} layers=${stack?.layers.map((l) => `${l.index}:${l.status}`).join(",") ?? "none"}`,
    };
  });
}

async function caseLabels(): Promise<CaseResult> {
  return withIsolated(async () => {
    const layers = plannedToStackedPrLayers([
      { title: "A", scope: "a", acceptance: "ok" },
      { title: "B", scope: "b", acceptance: "ok" },
      { title: "C", scope: "c", acceptance: "ok" },
    ]);
    const stack = {
      ticketId: "GH-42",
      createdAt: "2026-11-02T00:00:00.000Z",
      updatedAt: "2026-11-02T00:00:00.000Z",
      sourceText: MULTI,
      repoUrl: "https://github.com/example/test.git",
      reason: "stress:labels",
      layers,
    };
    const label = stackedPrPositionLabel(stack, 2);
    const brief = formatStackedPrLayerTask({
      stack,
      layer: layers[1]!,
      parentPrUrl: "https://github.com/example/test/pull/1",
      parentBranch: "cursor/gh-42-x-s01",
    });
    const ok =
      label === "GH-42 · layer 2/3" &&
      /Feature GH-42 · Layer 2 of 3/i.test(brief) &&
      /s02/.test(brief) &&
      /deliberately does NOT include/i.test(brief);
    return {
      id: "brief-gui-labels",
      ok,
      detail: `label=${label}`,
    };
  });
}

async function caseLiveOptional(): Promise<CaseResult[]> {
  const out: CaseResult[] = [];

  if (canUseTypeSafeJudge()) {
    try {
      const judge = createTypeSafeJudge();
      const tiny = await judge.chooseDeliveryShape({ text: TINY });
      const multi = await judge.chooseDeliveryShape({ text: MULTI });
      // Hard fail only if tiny stacks (violates false-single bias).
      const ok = tiny.action === "single_pr";
      out.push({
        id: "live-judge-shape",
        ok,
        detail: `tiny=${tiny.action} multi=${multi.action}${
          tiny.action === "single_pr" && multi.action === "stacked"
            ? " (ideal)"
            : tiny.action === "single_pr"
              ? " (acceptable bias toward single)"
              : " (BAD: tiny must stay single)"
        }`,
      });
    } catch (error) {
      out.push({
        id: "live-judge-shape",
        ok: false,
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  } else {
    out.push({
      id: "live-judge-shape",
      ok: true,
      detail: "skipped (no JUDGE_API_KEY)",
    });
  }

  if (await canUseManagerLlm()) {
    try {
      const prev = process.env.AGENT_SDLC_DATA_DIR;
      delete process.env.AGENT_SDLC_DATA_DIR;
      let layers;
      try {
        layers = await planStackedPrLayers({
          ticketId: "GH-STRESS-LIVE",
          text: MULTI,
        });
      } finally {
        if (prev !== undefined) process.env.AGENT_SDLC_DATA_DIR = prev;
      }
      out.push({
        id: "live-manager-planner",
        ok: layers.length >= 2,
        detail: `layers=${layers.length} titles=${layers.map((l) => l.title).join(" | ")}`,
      });
    } catch (error) {
      out.push({
        id: "live-manager-planner",
        ok: false,
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  } else {
    out.push({
      id: "live-manager-planner",
      ok: true,
      detail: "skipped (no CLOUD_AGENT_CODER_API_KEY)",
    });
  }

  return out;
}

async function main() {
  // Hermetic cases must not call live Grill / Orient / Wayfinder / quality-gate LLMs.
  process.env.VITEST = "true";
  console.log("=== Stacked PR stress ===\n");

  const results: CaseResult[] = [];
  results.push(await caseTinySingle());
  results.push(await casePendingHoldsUpper());
  results.push(await casePromoteOnGreen());
  results.push(await casePendingThenPromoteInProcess());
  results.push(await caseReconcilePromote());
  results.push(await caseLabels());
  results.push(...(await caseLiveOptional()));

  for (const r of results) {
    console.log(`${r.ok ? "PASS" : "FAIL"} ${r.id} — ${r.detail}`);
  }

  const hermetic = results.filter((r) => !r.id.startsWith("live-"));
  const live = results.filter((r) => r.id.startsWith("live-"));
  const hermeticPass = hermetic.filter((r) => r.ok).length;
  const livePass = live.filter((r) => r.ok).length;
  console.log(
    `\nHermetic ${hermeticPass}/${hermetic.length}; live ${livePass}/${live.length}`,
  );

  if (results.some((r) => !r.ok)) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
