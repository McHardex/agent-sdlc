import type { JudgePort } from "../judge.ts";
import { log } from "../log.ts";
import { getEffectiveSettings } from "../workspace.ts";
import { formatStackedPrLayerTask } from "../stackedPrBrief.ts";
import {
  planStackedPrLayers,
  plannedToStackedPrLayers,
  type StackedPrPlannerPort,
} from "../stackedPrPlanner.ts";
import { saveStackedPrManifest } from "../stackedPrs.ts";
import type { JobFinishHelpers } from "./finishJob.ts";
import { runWayfinderGate } from "./productGates.ts";
import type { RunJobInput } from "./types.ts";

export type DeliveryPlanResult =
  | {
      ok: true;
      codingBrief: string;
      stackedPrId?: string;
      stackedPrLayer?: number;
    }
  | { ok: false; status: string; detail: string };

/**
 * Judge delivery shape + optional stack planner — returns updated brief/layer ids.
 */
export async function planDeliveryShapeForJob(input: {
  runJobInput: RunJobInput;
  who: string;
  text: string;
  repoUrl: string;
  codingBrief: string;
  notifyPriority: "P0" | "P1" | "P2" | undefined;
  ticketId?: string;
  judge: JudgePort;
  finish: JobFinishHelpers["finish"];
  maybeNotify: JobFinishHelpers["maybeNotify"];
  isDrain: boolean;
  drainQueue: () => Promise<void>;
}): Promise<DeliveryPlanResult> {
  const {
    runJobInput,
    who,
    text,
    repoUrl,
    codingBrief: initialBrief,
    notifyPriority,
    ticketId,
    judge,
    finish,
    maybeNotify,
    isDrain,
    drainQueue,
  } = input;

  if (runJobInput.skipDeliveryShape || !ticketId) {
    return { ok: true, codingBrief: initialBrief };
  }

  const ticketMandatesStack =
    /\bmust\s+ship\s+as\s+stacked\b/i.test(text) ||
    (/\bstacked\s+atomic\s+layers?\b/i.test(text) &&
      /Phase\s*1/i.test(text) &&
      /Phase\s*2/i.test(text));
  const shape = ticketMandatesStack
    ? { action: "stacked" as const, reason: "ticket:mandates-stacked" }
    : await judge.chooseDeliveryShape({
        text,
        priority: notifyPriority,
      });
  log.info("job", "Judge picked delivery shape", {
    ticket: who,
    action: shape.action,
    reason: shape.reason,
  });

  if (shape.action !== "stacked") {
    return { ok: true, codingBrief: initialBrief };
  }

  const wayfinderBlock = await runWayfinderGate({ who, text });
  if (wayfinderBlock) {
    const result = await finish("needs_you", wayfinderBlock.detail);
    if (!isDrain) await drainQueue();
    return { ok: false, status: result.status, detail: result.detail };
  }

  const settings = await getEffectiveSettings();
  const planner: StackedPrPlannerPort =
    runJobInput.stackedPrPlanner ?? { plan: planStackedPrLayers };

  let codingBrief = initialBrief;
  let stackedPrId = runJobInput.stackedPrId;
  let stackedPrLayer = runJobInput.stackedPrLayer;

  try {
    const planned = await planner.plan({
      text,
      ticketId,
      apiKey: settings.cloudAgentCoderApiKey || undefined,
    });
    if (planned.length < 2) {
      log.info("job", "Stack planner returned one layer — single PR", {
        ticket: who,
      });
      return { ok: true, codingBrief, stackedPrId, stackedPrLayer };
    }
    const layers = plannedToStackedPrLayers(planned);
    layers[0]!.status = "coding";
    const stack = {
      ticketId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      sourceText: text,
      repoUrl,
      reason: shape.reason,
      layers,
    };
    await saveStackedPrManifest(stack);
    stackedPrId = ticketId;
    stackedPrLayer = 1;
    codingBrief = formatStackedPrLayerTask({
      stack,
      layer: layers[0]!,
    });
    log.info("job", "Stacked delivery — coding layer 1 only", {
      ticket: who,
      layers: layers.length,
      title: layers[0]!.title,
    });
    return { ok: true, codingBrief, stackedPrId, stackedPrLayer };
  } catch (error) {
    const err = error instanceof Error ? error.message : String(error);
    log.warn("job", "Stack planner unavailable — will retry", {
      ticket: who,
      err,
    });
    const result = await finish(
      "abandoned",
      `stack planner unavailable: ${err.slice(0, 200)}`,
    );
    await maybeNotify({
      outcome: "needs_you",
      title: "Stack planner unavailable — will retry",
      body: [
        `Ticket ${who}: could not plan stacked layers.`,
        err.slice(0, 280),
        "",
        "Same class as a GitHub outage — no fake plan. Ticket Intake will retry when Ask is healthy.",
      ].join("\n"),
      ...(ticketId ? { notifyTicketId: ticketId } : {}),
    });
    if (!isDrain) await drainQueue();
    return { ok: false, status: result.status, detail: result.detail };
  }
}
