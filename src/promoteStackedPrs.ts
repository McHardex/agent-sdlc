/**
 * Advance stacked PRs: mark CI-green layers, enqueue the next planned layer.
 */
import type { CiPort, CloudAgentCoderPort, MemoryPort, NotifierPort } from "./ports.ts";
import type { JudgePort } from "./judge.ts";
import { formatStackedPrLayerTask } from "./stackedPrBrief.ts";
import {
  listStackedPrManifests,
  loadStackedPrManifest,
  markStackedPrLayerCiGreen,
  markStackedPrLayerMerged,
  nextPlannedStackedPrLayer,
  patchStackedPrLayer,
} from "./stackedPrs.ts";
import { grillSettledMarker } from "./ticketGrill.ts";
import { log } from "./log.ts";
import {
  DAILY_CAP_USD,
  MONTHLY_CAP_USD,
  getSpendBreakdown,
} from "./budget.ts";

/**
 * If the tip layer is ci_green (or merged) and a planned layer remains, launch it.
 * Honors serial Cloud Agent Coder: runJob will queue if another job is running.
 */
export async function maybePromoteNextStackedPrLayer(input: {
  ticketId: string;
  judge: JudgePort;
  coder: CloudAgentCoderPort;
  ci: CiPort;
  memory: MemoryPort;
  notifier: NotifierPort;
}): Promise<{ promoted: boolean; detail: string }> {
  const stack = await loadStackedPrManifest(input.ticketId);
  if (!stack) return { promoted: false, detail: "no-stack" };

  const tip = [...stack.layers]
    .reverse()
    .find((l) =>
      ["ci_green", "merged", "needs_review", "pr_opened"].includes(l.status),
    );
  if (!tip || (tip.status !== "ci_green" && tip.status !== "merged")) {
    return { promoted: false, detail: "tip-not-ready" };
  }

  const next = nextPlannedStackedPrLayer(stack);
  if (!next) return { promoted: false, detail: "stack-complete" };

  const parentBranch = tip.branch;
  const parentPrUrl = tip.prUrl;
  // Parent ticket already passed grill; do not re-ask on promote.
  const task = [
    formatStackedPrLayerTask({
      stack,
      layer: next,
      ...(parentPrUrl ? { parentPrUrl } : {}),
      ...(parentBranch ? { parentBranch } : {}),
    }),
    "",
    grillSettledMarker(),
  ].join("\n");

  await patchStackedPrLayer(stack.ticketId, next.index, { status: "coding" });

  const spend = await getSpendBreakdown();
  const eventId = `stack-promote-${stack.ticketId}-s${String(next.index).padStart(2, "0")}-${Date.now()}`;

  log.info("stack", "Promoting next stack layer", {
    ticket: stack.ticketId,
    layer: next.index,
    of: stack.layers.length,
    title: next.title,
  });

  // Dynamic import avoids circular dependency with runJob.
  const { runJob } = await import("./runJob.ts");
  const result = await runJob({
    eventId,
    text: task,
    repoUrl: stack.repoUrl,
    dailySpendUsd: spend.daySpendUsd,
    dailyCapUsd: DAILY_CAP_USD,
    monthlySpendUsd: spend.monthSpendUsd,
    monthlyCapUsd: MONTHLY_CAP_USD, judge: input.judge,
    coder: input.coder,
    ci: input.ci,
    memory: input.memory,
    notifier: input.notifier,
    ticketId: stack.ticketId,
    isDrain: true,
    stackedPrLayer: next.index,
    stackedPrId: stack.ticketId,
    startingRef: parentBranch,
    skipDeliveryShape: true,
  });

  return {
    promoted: true,
    detail: `${result.status}:${result.detail}`,
  };
}

/**
 * Scan stacks after PR reconcile: mark merged layers, refresh CI, promote tips.
 */
export async function syncStackedPrsAfterReconcile(input: {
  closedPrUrls: string[];
  judge: JudgePort;
  coder: CloudAgentCoderPort;
  ci: CiPort;
  memory: MemoryPort;
  notifier: NotifierPort;
}): Promise<void> {
  const closed = new Set(input.closedPrUrls);
  const stacks = await listStackedPrManifests();
  for (const stack of stacks) {
    for (const layer of stack.layers) {
      if (layer.prUrl && closed.has(layer.prUrl) && layer.status !== "merged") {
        await markStackedPrLayerMerged({
          ticketId: stack.ticketId,
          layerIndex: layer.index,
        });
      }
    }

    // Pending → green: promote when CI clears on an open stack tip.
    const afterMerge = await loadStackedPrManifest(stack.ticketId);
    if (!afterMerge) continue;
    for (const layer of afterMerge.layers) {
      if (layer.status !== "pr_opened" || !layer.prUrl) continue;
      try {
        const obs = await input.ci.observePullRequest({ prUrl: layer.prUrl });
        if (obs.outcome === "pass") {
          await markStackedPrLayerCiGreen({
            ticketId: stack.ticketId,
            layerIndex: layer.index,
            prUrl: layer.prUrl,
            ...(layer.branch ? { branch: layer.branch } : {}),
            ...(layer.agentId ? { agentId: layer.agentId } : {}),
            ...(layer.agentUrl ? { agentUrl: layer.agentUrl } : {}),
          });
        }
      } catch (error) {
        log.warn("stack", "CI observe failed for stack layer", {
          ticket: stack.ticketId,
          layer: layer.index,
          err: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const fresh = await loadStackedPrManifest(stack.ticketId);
    if (!fresh) continue;
    const tip = [...fresh.layers]
      .reverse()
      .find((l) =>
        ["ci_green", "merged", "pr_opened", "needs_review"].includes(l.status),
      );
    if (tip && (tip.status === "ci_green" || tip.status === "merged")) {
      const promoted = await maybePromoteNextStackedPrLayer({
        ticketId: stack.ticketId, judge: input.judge,
        coder: input.coder,
        ci: input.ci,
        memory: input.memory,
        notifier: input.notifier,
      });
      if (!promoted.promoted) {
        const { maybeNotifyStackedPrMergeGuide } = await import(
          "./stackedPrMergeGuide.ts"
        );
        await maybeNotifyStackedPrMergeGuide({
          ticketId: stack.ticketId,
          notifier: input.notifier,
        });
      }
    }
  }
}

/** Open stack layer PRs that may not be the latest job row for the ticket. */
export async function stackWatchCandidates(): Promise<
  Array<{ ticketId: string; prUrl: string; layerIndex: number }>
> {
  const stacks = await listStackedPrManifests();
  const out: Array<{ ticketId: string; prUrl: string; layerIndex: number }> =
    [];
  for (const stack of stacks) {
    for (const layer of stack.layers) {
      if (
        layer.prUrl &&
        ["pr_opened", "ci_green", "needs_review", "coding"].includes(
          layer.status,
        )
      ) {
        out.push({
          ticketId: stack.ticketId,
          prUrl: layer.prUrl,
          layerIndex: layer.index,
        });
      }
    }
  }
  return out;
}
