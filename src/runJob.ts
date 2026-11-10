import { readReviewLessons } from "./reviewLessons.ts";
import { pickVerifyBand, type VerifyBand } from "./verifyContract.ts";
import { appendVerifyBriefToCodingTask } from "./runJob/codingBriefVerify.ts";
import { runCoderAttemptLoop } from "./runJob/coderAttemptLoop.ts";
import { isTicketRunning, listActiveRunning } from "./jobState.ts";
import { holdsCloudAgentSeat, judgeIndependence } from "./scheduler.ts";
import { withCloudAgentSeatLock } from "./cloudAgentSeatLock.ts";
import { withJudgeSpendTicket } from "./judgeSpendContext.ts";
import { log } from "./log.ts";
import {
  formatClassifyNeedsYouDetail,
  runTicketOrientGate,
  runTicketGrillGate,
} from "./runJob/productGates.ts";
import { getEffectiveSettings } from "./workspace.ts";
import { createJobFinishHelpers } from "./runJob/finishJob.ts";
import { drainNextQueued } from "./runJob/drainQueue.ts";
import { earlyExitIfDuplicateOrOverBudget } from "./runJob/preamble.ts";
import { pickCoderModelForJob } from "./runJob/pickCoderModel.ts";
import { planDeliveryShapeForJob } from "./runJob/planDeliveryShape.ts";
import { cloudAgentStartCount } from "./cloudAgentLedger.ts";
import { resolveExistingCloudAgentForTicket } from "./jobArchive.ts";
import { recordCodeReviewRun } from "./skillProof.ts";
import { type RunJobInput } from "./runJob/types.ts";

export type { RunJobInput } from "./runJob/types.ts";

/** In-process guard against the same Inngest event id being handled twice. */
const seen = new Set<string>();

const drainQueue = (input: RunJobInput) => drainNextQueued(input, runJob);

/**
 * Core checklist for one ticket event:
 * dedupe → budget → Judge classify → queue-if-busy → claim → code → PR Readiness Check → CI → notify → drain.
 * Judge is the decision PA; the coder only runs when Judge (or hard facts) say so.
 * Ticket text is the brief as-is (links/MCPs are the coder's concern).
 */
export async function runJob(input: RunJobInput): Promise<{
  status: string;
  detail: string;
}> {
  return withJudgeSpendTicket(input.ticketId, () => runJobBody(input));
}

async function runJobBody(input: RunJobInput): Promise<{
  status: string;
  detail: string;
}> {
  const {
    eventId,
    text,
    repoUrl,
    dailySpendUsd,
    dailyCapUsd,
    monthlySpendUsd,
    monthlyCapUsd,
    judge,
    coder,
    ci,
    memory,
    notifier,
    ticketId,
    isDrain = false,
  } = input;

  const who = ticketId ?? eventId;
  log.info("job", "Starting", {
    ticket: who,
    fromQueue: isDrain,
    preview: text.slice(0, 80),
  });

  if (seen.has(eventId)) {
    log.info("job", "Already handled this event", { ticket: who, eventId });
    return { status: "ignored_duplicate", detail: eventId };
  }
  seen.add(eventId);

  const { maybeNotify, finish, setNotifyPriority } = createJobFinishHelpers({
    runJobInput: input,
    who,
    text,
    judge,
    memory,
    notifier,
    repoUrl,
    ticketId,
    eventId,
  });

  const earlyExit = await earlyExitIfDuplicateOrOverBudget(input, {
    who,
    finish,
  });
  if (earlyExit) {
    return earlyExit;
  }

  let notifyPriority: "P0" | "P1" | "P2" | undefined;

  const humanAlreadyAnswered = /##\s*Human answer\b/i.test(text);
  let decision = await judge.classify({ text });
  // Resume-after-reply: do not bounce the same question back to needs_you.
  if (humanAlreadyAnswered && decision.label === "needs_you") {
    log.info("job", "Human already answered — coding anyway", {
      ticket: who,
    });
    decision = {
      ...decision,
      label: "ready_to_code",
    };
  }
  notifyPriority = decision.priority;
  setNotifyPriority(decision.priority);
  log.info("job", "Read the ticket", {
    ticket: who,
    decision:
      decision.label === "ready_to_code"
        ? "ready to code"
        : decision.label === "needs_you"
          ? "needs your decision"
          : "noise",
    priority: decision.priority,
  });

  if (decision.label === "noise") {
    const result = await finish("ignored_noise", "noise");
    if (!isDrain) await drainQueue(input);
    return result;
  }

  if (decision.label === "needs_you") {
    const result = await finish(
      "needs_you",
      formatClassifyNeedsYouDetail(text),
    );
    if (!isDrain) await drainQueue(input);
    return result;
  }

  const orientBlock = await runTicketOrientGate({
    who,
    text,
    notifyPriority,
    judge,
  });
  if (orientBlock) {
    const result = await finish("needs_you", orientBlock.detail);
    if (!isDrain) await drainQueue(input);
    return result;
  }

  const grillBlock = await runTicketGrillGate({
    who,
    text,
    notifyPriority,
    judge,
  });
  if (grillBlock) {
    const result = await finish("needs_you", grillBlock.detail);
    if (!isDrain) await drainQueue(input);
    return result;
  }

  // Slot lease: in-process lock + memory claim so parallel Inngest workers
  // cannot all observe free slots and all start Cloud Agents.
  const maxSeats = (await getEffectiveSettings()).maxCloudAgentSeats;
  const slot = await withCloudAgentSeatLock(async () => {
    const jobsNow = await memory.listJobs();
    const runningNow = listActiveRunning(jobsNow);
    // Drain may have already speculative-claimed this ticket under the seat lock.
    if (ticketId && isTicketRunning(jobsNow, ticketId)) {
      if (isDrain) {
        return { ok: true as const, runningNow };
      }
      return { ok: false as const, reason: "same-ticket" as const, runningNow };
    }
    const indep = judgeIndependence({
      candidate: {
        detail: text,
        ...(ticketId ? { ticketId } : {}),
        ...(input.stackedPrId ? { stackedPrId: input.stackedPrId } : {}),
      },
      running: runningNow,
    });
    if (!indep.ok) {
      return {
        ok: false as const,
        reason: "dependent" as const,
        detail: indep.reason,
        runningNow,
      };
    }
    if (!ticketId) {
      return { ok: true as const, runningNow };
    }
    if (runningNow.length >= maxSeats) {
      return { ok: false as const, reason: "full" as const, runningNow };
    }
    await memory.saveJob({
      eventId: `${eventId}-seat-claim`,
      status: "running",
      detail: text,
      createdAt: new Date().toISOString(),
      ticketId,
      repoUrl,
      ...(notifyPriority ? { priority: notifyPriority } : {}),
      ...(input.stackedPrId ? { stackedPrId: input.stackedPrId } : {}),
      ...(input.stackedPrLayer != null ? { stackedPrLayer: input.stackedPrLayer } : {}),
    });
    const afterClaim = await memory.listJobs();
    if (!holdsCloudAgentSeat({ jobs: afterClaim, ticketId, maxSeats })) {
      return {
        ok: false as const,
        reason: "full" as const,
        runningNow: listActiveRunning(afterClaim),
      };
    }
    return {
      ok: true as const,
      runningNow: listActiveRunning(afterClaim),
    };
  });
  if (!slot.ok) {
    if (slot.reason === "same-ticket") {
      log.info("job", "Waiting — same ticket already coding", { ticket: who });
      return finish("queued", text);
    }
    if (slot.reason === "dependent") {
      log.info("job", "Waiting — depends on or conflicts with a runner", {
        ticket: who,
        reason: slot.detail,
      });
      return finish("queued", text);
    }
    log.info("job", "Waiting for a free cloud agent seat", {
      ticket: who,
      running: slot.runningNow.length,
      maxSeats,
      waitingBehind: slot.runningNow
        .map((j) => j.ticketId ?? j.eventId)
        .filter((id) => id !== ticketId)
        .join(","),
    });
    return finish("queued", text);
  }
  if (ticketId) {
    log.info("job", "Claimed cloud agent seat", {
      ticket: who,
      running: slot.runningNow.length,
      maxSeats,
    });
  }

  let codingBrief = text;
  let stackedPrId = input.stackedPrId;
  let stackedPrLayer = input.stackedPrLayer;
  let startingRef = input.startingRef;
  const verifyBand: VerifyBand = pickVerifyBand({
    task: text,
    priority: notifyPriority,
  });

  const modePick = await judge.chooseCoderMode({
    text,
    priority: notifyPriority,
  });
  log.info("job", "Judge picked coder mode", {
    ticket: who,
    action: modePick.action,
    reason: modePick.reason,
  });
  if (modePick.action === "needs_you") {
    const result = await finish(
      "needs_you",
      modePick.note ||
        "How should we approach this — plan first, or implement now?",
    );
    if (!isDrain) await drainQueue(input);
    return result;
  }

  const deliveryPlan = await planDeliveryShapeForJob({
    runJobInput: input,
    who,
    text,
    repoUrl,
    codingBrief,
    notifyPriority,
    ticketId,
    judge,
    finish,
    maybeNotify,
    isDrain,
    drainQueue: () => drainQueue(input),
  });
  if (!deliveryPlan.ok) {
    return { status: deliveryPlan.status, detail: deliveryPlan.detail };
  }
  codingBrief = deliveryPlan.codingBrief;
  stackedPrId = deliveryPlan.stackedPrId ?? stackedPrId;
  stackedPrLayer = deliveryPlan.stackedPrLayer ?? stackedPrLayer;

  const { modelId, modelBand } = await pickCoderModelForJob({
    who,
    text,
    notifyPriority,
    judge,
    ...(ticketId ? { ticketId } : {}),
  });

  // Claim before side effects so a parallel twin sees "running" in memory.
  if (ticketId) {
    await memory.saveJob({
      eventId,
      status: "running",
      detail: text,
      createdAt: new Date().toISOString(),
      ticketId,
      repoUrl,
      ...(modelId ? { modelId } : {}),
      ...(stackedPrId ? { stackedPrId } : {}),
      ...(stackedPrLayer != null ? { stackedPrLayer } : {}),
    });
    log.info("job", "Started work", { ticket: ticketId });
  }

  {
    const lessons = await readReviewLessons();
    const enriched = appendVerifyBriefToCodingTask({
      codingBrief,
      verifyBand,
      lessons: lessons || undefined,
      stackedPrId,
      stackedPrLayer,
    });
    codingBrief = enriched.codingBrief;
    log.info("job", "Verify band for this ticket", {
      ticket: who,
      verifyBand,
      prePrMattRequired: enriched.prePrMattRequired,
      stacked: Boolean(stackedPrId),
    });
    if (enriched.prePrMattRequired && ticketId) {
      try {
        await recordCodeReviewRun(ticketId, await cloudAgentStartCount(ticketId));
      } catch (error) {
        log.error("job", "Could not save the code-review row", {
          ticket: ticketId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  const jobsForAgent = await memory.listJobs();
  const preferredAgentId = ticketId
    ? await resolveExistingCloudAgentForTicket(ticketId, jobsForAgent)
    : undefined;

  return runCoderAttemptLoop({
    runJobInput: input,
    who,
    text,
    repoUrl,
    eventId,
    ticketId,
    codingBrief,
    preferredAgentId,
    verifyBand,
    notifyPriority,
    modePick,
    modelId,
    modelBand,
    startingRef,
    stackedPrId,
    stackedPrLayer,
    isDrain,
    coder,
    ci,
    memory,
    notifier,
    judge,
    finish,
    maybeNotify,
    drainQueue: () => drainQueue(input),
    qualityGate: input.qualityGate,
  });
}
