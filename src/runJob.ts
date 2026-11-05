import type {
  CiPort,
  CoderPort,
  MemoryPort,
  NotifierPort,
  NotifyChoice,
  StartTaskResult,
} from "./ports.ts";
import { routeAttention } from "./attentionRouter.ts";
import { recordPrSpend } from "./budget.ts";
import { checkDefinitionOfDone } from "./dod.ts";
import {
  fetchPrReviewContext,
  formatDefenseFollowUp,
  runDefenseReview,
  type DefenseReview,
} from "./defenseReview.ts";
import { readReviewLessons } from "./reviewLessons.ts";
import {
  formatVerificationSectionTemplate,
  formatVerifyBrief,
  pickVerifyBand,
  type VerifyBand,
} from "./verifyContract.ts";
import {
  BLOCKING_JOB_STATUSES,
  isTicketRunning,
  latestByTicketId,
  listActiveRunning,
} from "./jobState.ts";
import {
  holdsCoderSlot,
  judgeIndependence,
  pickNextQueued,
} from "./scheduler.ts";
import { withCoderSlotLock } from "./slotLock.ts";
import type { JobRecord } from "./ports.ts";
import {
  commentOnGithubIssue,
  githubIssueNumber,
} from "./githubIssueComment.ts";
import {
  conflictFollowUpComment,
  waitForPullRequestMergeState,
} from "./githubPrMerge.ts";
import { type CoderModelBand, type JevPort, type OutcomeKind } from "./jev.ts";
import { discoverCoderModelAllowlist } from "./coderModels.ts";
import { completeTaskSummary, shortSummary } from "./humanBrief.ts";
import { withJevSpendTicket } from "./jevSpendContext.ts";
import { buildNeedsYouNotify } from "./needsYouNotify.ts";
import { extractDecisionAsk, ticketOneLiner } from "./needsYouAsk.ts";
import { log } from "./log.ts";
import { ageMs, clearStaleJobs, isStaleJob } from "./staleJobs.ts";
import {
  extractGrillQuestion,
  formatGrillAsk,
  shouldSkipGrill,
} from "./ticketGrill.ts";
import {
  formatGrillRoundAsk,
  produceGrillRound,
} from "./mattGrilling.ts";
import {
  formatWayfinderAsk,
  produceWayfinderRound,
  shouldSkipWayfinder,
} from "./mattWayfinder.ts";
import { formatStackLayerTask } from "./stackBrief.ts";
import {
  planStackLayers,
  plannedToStackLayers,
  type StackPlannerPort,
} from "./stackPlanner.ts";
import {
  markStackLayerCiGreen,
  markStackLayerPrOpened,
  saveStack,
} from "./stack.ts";
import { getEffectiveSettings, setRunState } from "./workspace.ts";

/** In-process guard against the same Inngest event id being handled twice. */
const seen = new Set<string>();

/** Hard cap so a flaky coder cannot burn the daily budget. */
const MAX_CODER_ATTEMPTS = 3;

type RunJobInput = {
  eventId: string;
  text: string;
  repoUrl: string;
  dailySpendUsd: number;
  dailyCapUsd: number;
  monthlySpendUsd: number;
  monthlyCapUsd: number;
  /** Required — TypeSafe Jev (or hermetic test double). */
  jev: JevPort;
  coder: CoderPort;
  ci: CiPort;
  memory: MemoryPort;
  notifier: NotifierPort;
  ticketId?: string;
  /** When true, do not chain another drain (prevents deep recursion). */
  isDrain?: boolean;
  /** Skip Jev delivery-shape + planner (stack promote already decided). */
  skipDeliveryShape?: boolean;
  stackId?: string;
  stackLayer?: number;
  /** Previous stack layer branch (or repo default). */
  startingRef?: string;
  /** Stack layer planner (default: Cursor Manager Ask). */
  stackPlanner?: StackPlannerPort;
  /**
   * After a stacked layer PR opens with pending CI, wait in-process then promote.
   * Defaults: ~6 min (36 × 10s). Override in hermetic tests (e.g. delayMs: 0).
   */
  stackCiWait?: { attempts?: number; delayMs?: number };
  /**
   * Defense review after DoD (default: Manager Ask fresh-eyes).
   * Hermetic tests inject a clean stub to avoid live Ask spend.
   */
  defenseReview?: typeof runDefenseReview;
  /**
   * Refresh PR body before DoD / after followUps (default: GitHub fetch).
   * Hermetic tests may return the coder's last known body.
   */
  fetchPrBody?: (prUrl: string) => Promise<string>;
};

/**
 * Core checklist for one ticket event:
 * dedupe → budget → Jev classify → queue-if-busy → claim → code → DoD → CI → notify → drain.
 * Jev is the decision PA; the coder only runs when Jev (or hard facts) say so.
 * Ticket text is the brief as-is (links/MCPs are the coder's concern).
 */
export async function runJob(input: RunJobInput): Promise<{
  status: string;
  detail: string;
}> {
  return withJevSpendTicket(input.ticketId, () => runJobBody(input));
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
    jev,
    coder,
    ci,
    memory,
    notifier,
    ticketId,
    isDrain = false,
  } = input;

  const who = ticketId ?? eventId;
  const ticketSummary = shortSummary(text);
  const ticketBlurb = completeTaskSummary(text);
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

  let notifyPriority: "P0" | "P1" | "P2" | undefined;

  const maybeNotify = async ({
    outcome,
    title,
    body,
    bodyIsHtml,
    choices,
    notifyTicketId,
  }: {
    outcome: OutcomeKind;
    title: string;
    body: string;
    bodyIsHtml?: boolean;
    choices?: NotifyChoice[];
    notifyTicketId?: string;
  }) => {
    await routeAttention({
      jev,
      notifier,
      outcome,
      title,
      body,
      scope: "job",
      who,
      ...(bodyIsHtml ? { bodyIsHtml: true } : {}),
      ...(notifyPriority ? { priority: notifyPriority } : {}),
      ...(choices?.length ? { choices } : {}),
      ...(notifyTicketId ? { ticketId: notifyTicketId } : {}),
    });
  };

  const finish = async (
    status: string,
    detail: string,
    extras?: {
      branch?: string;
      agentId?: string;
      agentUrl?: string;
      activeRunId?: string;
      modelId?: string;
      stackId?: string;
      stackLayer?: number;
    },
  ) => {
    // Always say what happened — silent exits make the system feel broken.
    const plain =
      status === "pr_opened"
        ? "Pull request ready"
        :       status === "needs_you"
          ? "Needs your decision"
          : status === "ignored_noise"
            ? "Ignored as noise"
            : status === "queued"
              ? "Waiting in line"
              : status === "paused_budget"
                ? "Paused for budget"
                : status === "ignored_duplicate"
                  ? "Skipped — already handled"
                  : status;
    log.info("job", plain, {
      ticket: who,
      status,
      detail: detail.slice(0, 160),
      ...(extras?.branch ? { branch: extras.branch } : {}),
    });

    const queueKind =
      status === "queued"
        ? input.skipDeliveryShape || input.stackLayer != null
          ? ("promote" as const)
          : ("new" as const)
        : undefined;
    await memory.saveJob({
      eventId,
      status,
      detail,
      createdAt: new Date().toISOString(),
      ...(ticketId ? { ticketId } : {}),
      ...(ticketSummary ? { summary: ticketSummary } : {}),
      ...(ticketBlurb ? { blurb: ticketBlurb } : {}),
      ...(notifyPriority ? { priority: notifyPriority } : {}),
      ...(queueKind ? { queueKind } : {}),
      ...(status === "queued" ||
      status === "running" ||
      status === "needs_you"
        ? {
            repoUrl,
            ...(extras?.agentId ? { agentId: extras.agentId } : {}),
            ...(extras?.agentUrl ? { agentUrl: extras.agentUrl } : {}),
            ...(extras?.activeRunId ? { activeRunId: extras.activeRunId } : {}),
            ...(extras?.branch ? { branch: extras.branch } : {}),
            ...(extras?.modelId ? { modelId: extras.modelId } : {}),
            ...(extras?.stackId ? { stackId: extras.stackId } : {}),
            ...(extras?.stackLayer != null
              ? { stackLayer: extras.stackLayer }
              : {}),
          }
        : {}),
      ...(status === "pr_opened"
        ? {
            repoUrl,
            ...(extras?.branch ? { branch: extras.branch } : {}),
            ...(extras?.agentId ? { agentId: extras.agentId } : {}),
            ...(extras?.agentUrl ? { agentUrl: extras.agentUrl } : {}),
            ...(extras?.modelId ? { modelId: extras.modelId } : {}),
            ...(extras?.stackId ? { stackId: extras.stackId } : {}),
            ...(extras?.stackLayer != null
              ? { stackLayer: extras.stackLayer }
              : {}),
          }
        : {}),
    });

    if (status === "pr_opened") {
      // Issue comment first — survives even if the notify webhook is down.
      if (
        ticketId &&
        githubIssueNumber(ticketId) !== null &&
        !/github\.com\/example\//i.test(repoUrl)
      ) {
        try {
          const noted = await commentOnGithubIssue({
            repoUrl,
            ticketId,
            body: `Opened a PR for review:\n${detail}`,
          });
          log.info("job", "Left a comment on the issue", {
            ticket: who,
            detail: noted.detail,
          });
        } catch (error) {
          log.warn("job", "Could not comment on the issue", {
            ticket: who,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      await maybeNotify({
        outcome: "pr_opened",
        title: "PR ready for your review",
        body: detail,
      });
    }

    if (status === "needs_you") {
      const prior = ticketId
        ? latestByTicketId(await memory.listJobs()).get(ticketId)
        : undefined;
      const priorPr =
        prior?.detail?.startsWith("http") && /\/pull\//i.test(prior.detail)
          ? prior.detail
          : undefined;
      const ping = buildNeedsYouNotify({
        ...(ticketId ? { ticketId } : {}),
        ask: detail,
        taskPreview: text,
        ...(ticketSummary ? { summary: ticketSummary } : {}),
        ...(ticketBlurb ? { context: ticketBlurb } : {}),
        repoUrl,
        ...(prior?.agentUrl || extras?.agentUrl
          ? { agentUrl: prior?.agentUrl || extras?.agentUrl }
          : {}),
        ...(priorPr ? { prUrl: priorPr } : {}),
      });
      await maybeNotify({
        outcome: "needs_you",
        title: ping.title,
        body: ping.body,
        bodyIsHtml: true,
        choices: ping.choices,
        ...(ticketId ? { notifyTicketId: ticketId } : {}),
      });
    }

    // F9/F11: budget pause must ping + flip GUI off "running".
    if (status === "paused_budget") {
      try {
        await setRunState("paused");
        log.info("job", "Operator runState → paused (budget)", {
          ticket: who,
          detail: detail.slice(0, 120),
        });
      } catch (error) {
        log.warn("job", "Could not pause operator runState after budget", {
          ticket: who,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      await maybeNotify({
        outcome: "paused_budget",
        title: "Paused — daily budget reached",
        body: [
          detail,
          "",
          "New tickets will not start until you raise the cap or wait for tomorrow, then Start again.",
          ticketId ? `Blocked ticket: ${ticketId}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        ...(ticketId ? { notifyTicketId: ticketId } : {}),
      });
    }

    return { status, detail };
  };

  // Cross-event dedupe: use the *latest* status for this ticket (memory is append-only).
  // Stale running/queued get abandoned first so a crashed claim cannot stick forever.
  if (ticketId && !isDrain) {
    await clearStaleJobs({ memory });
    const prior = latestByTicketId(await memory.listJobs()).get(ticketId);
    if (prior && BLOCKING_JOB_STATUSES.has(prior.status) && !isStaleJob(prior)) {
      const ageMinutes = Math.round(ageMs(prior) / 60_000);
      if (prior.status === "running" || prior.status === "queued") {
        log.warn("job", "Still in progress — not starting again yet", {
          ticket: ticketId,
          status: prior.status,
          ageMinutes,
        });
      }
      return finish(
        "ignored_duplicate",
        `ticket ${ticketId} already ${prior.status}`,
      );
    }
  }

  if (monthlySpendUsd >= monthlyCapUsd) {
    return finish(
      "paused_budget",
      `month spent ${monthlySpendUsd} of ${monthlyCapUsd}`,
    );
  }

  if (dailySpendUsd >= dailyCapUsd) {
    return finish("paused_budget", `spent ${dailySpendUsd} of ${dailyCapUsd}`);
  }

  const humanAlreadyAnswered = /##\s*Human answer\b/i.test(text);
  let decision = await jev.classify({ text });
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
    if (!isDrain) await drainOldestQueued(input);
    return result;
  }

  if (decision.label === "needs_you") {
    const question = extractDecisionAsk(text);
    const about = ticketOneLiner(text);
    const result = await finish(
      "needs_you",
      formatGrillAsk(question, about),
    );
    if (!isDrain) await drainOldestQueued(input);
    return result;
  }

  // Layer 1 brake: Matt grilling (multi-round) when Jev says product fog.
  if (!shouldSkipGrill(text)) {
    const grill = await jev.grillTicket({
      text,
      priority: notifyPriority,
    });
    log.info("job", "Ticket grill gate", {
      ticket: who,
      action: grill.action,
      reason: grill.reason,
    });
    if (grill.action === "ask") {
      const round = await produceGrillRound({
        ticketText: text,
        conversation: text,
        round: 1,
      });
      const detail =
        !round.frontierEmpty && round.roundMarkdown.trim()
          ? formatGrillRoundAsk({
              round: 1,
              roundMarkdown: round.roundMarkdown,
              decisionsSoFar: round.decisionsSoFar,
              ticketPreview: ticketOneLiner(text),
            })
          : formatGrillAsk(extractGrillQuestion(text), ticketOneLiner(text));
      const result = await finish("needs_you", detail);
      if (!isDrain) await drainOldestQueued(input);
      return result;
    }
  }

  // Slot lease: in-process lock + memory claim so parallel Inngest workers
  // cannot all observe free slots and all start Cloud Agents.
  const maxSlots = (await getEffectiveSettings()).maxConcurrentCoders;
  const slot = await withCoderSlotLock(async () => {
    const jobsNow = await memory.listJobs();
    const runningNow = listActiveRunning(jobsNow);
    if (ticketId && isTicketRunning(jobsNow, ticketId)) {
      return { ok: false as const, reason: "same-ticket" as const, runningNow };
    }
    const indep = judgeIndependence({
      candidate: {
        detail: text,
        ...(ticketId ? { ticketId } : {}),
        ...(input.stackId ? { stackId: input.stackId } : {}),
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
    if (runningNow.length >= maxSlots) {
      return { ok: false as const, reason: "full" as const, runningNow };
    }
    await memory.saveJob({
      eventId: `${eventId}-slot-claim`,
      status: "running",
      detail: text,
      createdAt: new Date().toISOString(),
      ticketId,
      repoUrl,
      ...(notifyPriority ? { priority: notifyPriority } : {}),
      ...(input.stackId ? { stackId: input.stackId } : {}),
      ...(input.stackLayer != null ? { stackLayer: input.stackLayer } : {}),
    });
    const afterClaim = await memory.listJobs();
    if (!holdsCoderSlot({ jobs: afterClaim, ticketId, maxSlots })) {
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
    log.info("job", "Waiting for a free coder slot", {
      ticket: who,
      running: slot.runningNow.length,
      maxSlots,
      waitingBehind: slot.runningNow
        .map((j) => j.ticketId ?? j.eventId)
        .filter((id) => id !== ticketId)
        .join(","),
    });
    return finish("queued", text);
  }
  if (ticketId) {
    log.info("job", "Claimed coder slot", {
      ticket: who,
      running: slot.runningNow.length,
      maxSlots,
    });
  }

  let codingBrief = text;
  let stackId = input.stackId;
  let stackLayer = input.stackLayer;
  let startingRef = input.startingRef;
  const verifyBand: VerifyBand = pickVerifyBand({
    task: text,
    priority: notifyPriority,
  });

  const settings = await getEffectiveSettings();

  const modePick = await jev.chooseCoderMode({
    text,
    priority: notifyPriority,
  });
  log.info("job", "Jev picked coder mode", {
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
    if (!isDrain) await drainOldestQueued(input);
    return result;
  }

  // Delivery shape: single PR (default) vs stacked atomic layers.
  if (!input.skipDeliveryShape && ticketId) {
    // Honor explicit ticket mandates — don't let a thin resume brief collapse a stack.
    const ticketMandatesStack =
      /\bmust\s+ship\s+as\s+stacked\b/i.test(text) ||
      (/\bstacked\s+atomic\s+layers?\b/i.test(text) &&
        /Phase\s*1/i.test(text) &&
        /Phase\s*2/i.test(text));
    const shape = ticketMandatesStack
      ? {
          action: "stacked" as const,
          reason: "ticket:mandates-stacked",
        }
      : await jev.chooseDeliveryShape({
          text,
          priority: notifyPriority,
        });
    log.info("job", "Jev picked delivery shape", {
      ticket: who,
      action: shape.action,
      reason: shape.reason,
    });
    if (shape.action === "stacked") {
      // Wayfinder: decision map before spending stacked coder runs.
      if (!shouldSkipWayfinder(text)) {
        const map = await produceWayfinderRound({
          ticketText: text,
          conversation: text,
        });
        if (!map.mapClear) {
          const detail = formatWayfinderAsk({
            mapMarkdown:
              map.mapMarkdown.trim() ||
              "Clarify stacked destination and first decision before coding.",
            ticketPreview: ticketOneLiner(text),
          });
          log.info("job", "Wayfinder gate — needs decisions", {
            ticket: who,
          });
          const result = await finish("needs_you", detail);
          if (!isDrain) await drainOldestQueued(input);
          return result;
        }
      }
      const planner = input.stackPlanner ?? { plan: planStackLayers };
      try {
        const planned = await planner.plan({
          text,
          ticketId,
          apiKey: settings.cursorApiKey || undefined,
        });
        if (planned.length < 2) {
          // Planner said one layer — honest single PR, not a fake stack.
          log.info("job", "Stack planner returned one layer — single PR", {
            ticket: who,
          });
        } else {
          const layers = plannedToStackLayers(planned);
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
          await saveStack(stack);
          stackId = ticketId;
          stackLayer = 1;
          codingBrief = formatStackLayerTask({
            stack,
            layer: layers[0]!,
          });
          log.info("job", "Stacked delivery — coding layer 1 only", {
            ticket: who,
            layers: layers.length,
            title: layers[0]!.title,
          });
        }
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
            "Same class as a GitHub outage — no fake plan. Intake will retry when Ask is healthy.",
          ].join("\n"),
          ...(ticketId ? { notifyTicketId: ticketId } : {}),
        });
        if (!isDrain) await drainOldestQueued(input);
        return result;
      }
    }
  }

  // Prefer live Cloud Agents catalog; optional profile overrides still win per band.
  const discovered = await discoverCoderModelAllowlist({
    apiKey: settings.cursorApiKey,
  });
  const allowlist: Partial<Record<CoderModelBand, string>> = {
    ...discovered.allowlist,
    ...(settings.coderModelCheap
      ? { cheap: settings.coderModelCheap }
      : {}),
    ...(settings.coderModelStandard
      ? { standard: settings.coderModelStandard }
      : {}),
    ...(settings.coderModelStrong
      ? { strong: settings.coderModelStrong }
      : {}),
  };
  // Hermetic tests / offline without network: keep a tiny fallback only when
  // AGENT_SDLC_DATA_DIR is set (test harness) or CODER_MODEL_ID is explicit.
  if (Object.keys(allowlist).length === 0) {
    const testFallback =
      process.env.AGENT_SDLC_DATA_DIR?.trim() ||
      process.env.CODER_MODEL_ID?.trim();
    if (testFallback && process.env.CODER_MODEL_ID?.trim()) {
      allowlist.standard = process.env.CODER_MODEL_ID.trim();
    } else if (process.env.AGENT_SDLC_DATA_DIR?.trim()) {
      allowlist.standard = "composer-2";
    }
  }

  let modelId: string | undefined;
  let modelBand: CoderModelBand | undefined;
  let modelReason = "cursor-account-default";
  if (Object.keys(allowlist).length > 0) {
    const modelPick = await jev.chooseCoderModel({
      text,
      priority: notifyPriority,
      allowlist,
      defaultBand: settings.coderModelDefaultBand,
    });
    modelId = modelPick.modelId;
    modelBand = modelPick.band;
    modelReason = modelPick.reason;
    log.info("job", "Jev picked a coder model", {
      ticket: who,
      band: modelBand,
      modelId,
      reason: modelReason,
    });
  } else {
    log.info("job", "Using Cursor account default coder model", {
      ticket: who,
    });
  }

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
      ...(stackId ? { stackId } : {}),
      ...(stackLayer != null ? { stackLayer } : {}),
    });
    log.info("job", "Started work", { ticket: ticketId });
  }

  // Enrich brief once after stack shape is known (verify band + lessons).
  {
    const lessons = await readReviewLessons();
    const layerNote =
      stackId && stackLayer != null
        ? `Stack layer ${stackLayer} only — prove this layer's acceptance, not the whole ticket.`
        : undefined;
    codingBrief = [
      codingBrief,
      "",
      formatVerifyBrief(verifyBand),
      "",
      formatVerificationSectionTemplate(verifyBand),
      layerNote ? `\n## Stack scope\n${layerNote}` : "",
      lessons
        ? `\n## Factory review lessons (follow these)\n${lessons}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");
    log.info("job", "Verify band for this ticket", {
      ticket: who,
      verifyBand,
      stacked: Boolean(stackId),
    });
  }

  let lastError = "unknown coder error";
  let opened: StartTaskResult | null = null;
  /** Only CI *failures* (not pending) should push a fix commit. */
  let needsCiFix = false;
  /** Merge conflicts with base — same PR/branch follow-up. */
  let needsConflictFix = false;
  /** Defense findings — same coder followUp (no second agent slot). */
  let needsDefenseFix = false;
  let lastDefense: DefenseReview | null = null;
  /** After a followUp, re-fetch PR body before DoD. */
  let refreshPrBody = false;
  const defenseFn = input.defenseReview ?? runDefenseReview;

  async function syncPrBody(current: StartTaskResult): Promise<StartTaskResult> {
    if (!current.prUrl || !refreshPrBody) return current;
    refreshPrBody = false;
    try {
      const body = input.fetchPrBody
        ? await input.fetchPrBody(current.prUrl)
        : (await fetchPrReviewContext(current.prUrl)).body;
      if (body.trim()) return { ...current, prBody: body };
    } catch (error) {
      log.warn("job", "Could not refresh PR body before DoD", {
        ticket: who,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return current;
  }

  for (let attempt = 1; attempt <= MAX_CODER_ATTEMPTS; attempt++) {
    log.info("job", "Asking the coder to work", {
      ticket: who,
      attempt,
      of: MAX_CODER_ATTEMPTS,
      fixingChecks: needsCiFix,
      fixingConflicts: needsConflictFix,
      fixingDefense: needsDefenseFix,
    });
    try {
      if (!opened) {
        opened = await coder.startTask({
          repoUrl,
          task: codingBrief,
          mode: modePick.action,
          ...(modelId ? { modelId } : {}),
          ...(startingRef ? { startingRef } : {}),
        });
        if (ticketId && opened.agentId) {
          await memory.saveJob({
            eventId: `${eventId}-agent`,
            status: "running",
            detail: text,
            createdAt: new Date().toISOString(),
            ticketId,
            repoUrl,
            agentId: opened.agentId,
            ...(modelId ? { modelId } : {}),
            ...(opened.agentUrl ? { agentUrl: opened.agentUrl } : {}),
            ...(opened.activeRunId ? { activeRunId: opened.activeRunId } : {}),
            ...(opened.branch ? { branch: opened.branch } : {}),
            ...(stackId ? { stackId } : {}),
            ...(stackLayer != null ? { stackLayer } : {}),
          });
        }
        if (opened.needsHuman) {
          log.info("job", "Coder asked for a human decision", {
            ticket: who,
            question: opened.needsHuman.question.slice(0, 120),
            agentId: opened.agentId ?? null,
          });
          return finish("needs_you", opened.needsHuman.question, {
            ...(opened.branch ? { branch: opened.branch } : {}),
            ...(opened.agentId ? { agentId: opened.agentId } : {}),
            ...(opened.agentUrl ? { agentUrl: opened.agentUrl } : {}),
            ...(opened.activeRunId ? { activeRunId: opened.activeRunId } : {}),
            ...(modelId ? { modelId } : {}),
          });
        }
        if (!opened.prUrl) {
          throw new Error("Coder returned neither PR nor ASK_HUMAN");
        }
        log.info("job", "Coder opened a pull request", {
          ticket: who,
          prUrl: opened.prUrl,
          branch: opened.branch,
          ...(modelId ? { modelId } : {}),
        });
        needsCiFix = false;
        needsConflictFix = false;
        needsDefenseFix = false;
      } else if (needsConflictFix) {
        log.info("job", "Asking the coder to resolve merge conflicts", {
          ticket: who,
          prUrl: opened.prUrl,
        });
        await coder.followUp({
          repoUrl,
          branch: opened.branch,
          comment: lastError,
          ...(opened.agentId ? { agentId: opened.agentId } : {}),
          prUrl: opened.prUrl,
          ...(modelId ? { modelId } : {}),
        });
        needsConflictFix = false;
        refreshPrBody = true;
      } else if (needsDefenseFix && lastDefense) {
        log.info("job", "Asking the coder to address defense findings", {
          ticket: who,
          prUrl: opened.prUrl,
          findings: lastDefense.findings.length,
        });
        await coder.followUp({
          repoUrl,
          branch: opened.branch,
          comment: formatDefenseFollowUp(lastDefense),
          ...(opened.agentId ? { agentId: opened.agentId } : {}),
          prUrl: opened.prUrl,
          ...(modelId ? { modelId } : {}),
        });
        needsDefenseFix = false;
        refreshPrBody = true;
      } else if (needsCiFix) {
        // Same PR/branch — red CI should not open a second PR.
        log.info("job", "Asking the coder to fix failing checks", {
          ticket: who,
          prUrl: opened.prUrl,
        });
        await coder.followUp({
          repoUrl,
          branch: opened.branch,
          comment: `Fix CI failure: ${lastError}`,
          ...(opened.agentId ? { agentId: opened.agentId } : {}),
          prUrl: opened.prUrl,
          ...(modelId ? { modelId } : {}),
        });
        needsCiFix = false;
        refreshPrBody = true;
      }

      opened = await syncPrBody(opened);

      // DoD criteria still come from the ticket text, not the enriched brief.
      // Prefer same-PR followUp over opening a second PR when body is incomplete.
      const dod = checkDefinitionOfDone({
        prUrl: opened.prUrl!,
        task: text,
        prBody: opened.prBody ?? "",
      });
      if (!dod.ok) {
        lastError = dod.reasons.join("; ");
        log.warn("job", "Pull request is missing required details", {
          ticket: who,
          reasons: lastError,
          attempt,
        });
        await coder.followUp({
          repoUrl,
          branch: opened.branch,
          comment: [
            "Definition of done failed — update this same PR (do not open another).",
            "",
            ...dod.reasons.map((r, i) => `${i + 1}. ${r}`),
            "",
            "Fill ## Verification and ensure acceptance criteria appear in the PR body.",
          ].join("\n"),
          ...(opened.agentId ? { agentId: opened.agentId } : {}),
          prUrl: opened.prUrl,
          ...(modelId ? { modelId } : {}),
        });
        needsCiFix = false;
        needsConflictFix = false;
        needsDefenseFix = false;
        refreshPrBody = true;
        continue;
      }

      // Fresh-eyes defense (Manager Ask) before ready ping — same coder fixes findings.
      const layerNote =
        stackId && stackLayer != null
          ? `Only layer ${stackLayer} of stack ${stackId} — ignore out-of-layer scope.`
          : undefined;
      lastDefense = await defenseFn({
        ...(ticketId ? { ticketId } : {}),
        task: codingBrief,
        prUrl: opened.prUrl!,
        verifyBand,
        ...(layerNote ? { layerNote } : {}),
      });
      if (!lastDefense.clean) {
        lastError = lastDefense.findings.join("; ") || lastDefense.summary;
        log.warn("job", "Defense review found issues", {
          ticket: who,
          findings: lastDefense.findings.length,
          summary: lastDefense.summary.slice(0, 120),
        });
        needsDefenseFix = true;
        continue;
      }

      // CI is observed, not owned. Pending checks (e.g. Bugbot) must not
      // block "PR ready" — Cloud Agents / humans can finish CI later.
      // Ambiguous soft failures are judged by Jev (via createJudgingCi).
      const checks = await ci.observePullRequest({ prUrl: opened.prUrl! });
      const checkPlain =
        checks.outcome === "pass"
          ? "Checks look fine"
          : checks.outcome === "fail"
            ? "Checks failed"
            : checks.outcome === "needs_you"
              ? "Checks need a human decision"
              : "Checks still running";
      log.info("job", checkPlain, {
        ticket: who,
        outcome: checks.outcome,
        detail: checks.detail.slice(0, 120),
      });
      if (checks.outcome === "needs_you") {
        return finish("needs_you", checks.detail);
      }
      if (checks.outcome === "fail") {
        lastError = checks.detail;
        needsCiFix = true;
        continue;
      }

      // Conflicts often appear right after open (or when main moves). Wait out
      // GitHub's mergeable=null window, then ask the coder to rebase if dirty.
      const merge = await waitForPullRequestMergeState({
        prUrl: opened.prUrl!,
      });
      if (merge?.conflicting) {
        lastError = conflictFollowUpComment(merge);
        log.warn("job", "Pull request has merge conflicts", {
          ticket: who,
          prUrl: opened.prUrl,
          mergeableState: merge.mergeableState,
          baseRef: merge.baseRef,
        });
        needsConflictFix = true;
        continue;
      }
      if (merge && merge.mergeable === null) {
        log.info(
          "job",
          "Merge state still computing — continuing; cron will catch conflicts",
          { ticket: who, prUrl: opened.prUrl },
        );
      }

      const spend = await recordPrSpend({
        cost: opened.cost,
        usage: opened.usage,
        ...(ticketId ? { ticketId } : {}),
      });
      if (spend.skipped) {
        log.warn(
          "job",
          "No real cost yet from Cloud Agents — budget not updated",
          {
            ticket: who,
            daySpendUsd: spend.daySpendUsd,
            monthSpendUsd: spend.monthSpendUsd,
          },
        );
      } else {
        const sourcePlain =
          spend.source === "billed"
            ? "what Cursor charged"
            : spend.source === "list_price"
              ? "list price before discounts"
              : "token estimate (cost not settled yet)";
        log.info("job", "Recorded spend for this pull request", {
          ticket: who,
          addedUsd: spend.addedUsd,
          daySpendUsd: spend.daySpendUsd,
          monthSpendUsd: spend.monthSpendUsd,
          basedOn: sourcePlain,
        });
      }

      const result = await finish("pr_opened", opened.prUrl, {
        branch: opened.branch,
        ...(opened.agentId ? { agentId: opened.agentId } : {}),
        ...(opened.agentUrl ? { agentUrl: opened.agentUrl } : {}),
        ...(stackId ? { stackId } : {}),
        ...(stackLayer != null ? { stackLayer } : {}),
      });

      if (ticketId && stackId && stackLayer != null && opened.prUrl) {
        try {
          const { normalizeOpenedStackLayer } = await import(
            "./stackNormalize.ts"
          );
          const normalized = await normalizeOpenedStackLayer({
            ticketId: stackId,
            layerIndex: stackLayer,
            prUrl: opened.prUrl,
            branch: opened.branch,
            ...(opened.agentId ? { agentId: opened.agentId } : {}),
            ...(opened.agentUrl ? { agentUrl: opened.agentUrl } : {}),
          });
          // Prefer canonical PR/branch for job memory + notify.
          if (normalized.prUrl !== opened.prUrl) {
            await memory.saveJob({
              eventId: `${eventId}-stack-canonical`,
              status: "pr_opened",
              detail: normalized.prUrl,
              createdAt: new Date().toISOString(),
              ticketId,
              repoUrl,
              branch: normalized.branch,
              ...(opened.agentId ? { agentId: opened.agentId } : {}),
              ...(opened.agentUrl ? { agentUrl: opened.agentUrl } : {}),
              ...(stackId ? { stackId } : {}),
              ...(stackLayer != null ? { stackLayer } : {}),
            });
            await maybeNotify({
              outcome: "pr_opened",
              title: "PR ready for your review",
              body: [
                normalized.prUrl,
                "",
                `GitHub stacked layer ${stackLayer} (canonical branch \`${normalized.branch}\`).`,
                normalized.githubStackNumber
                  ? `GitHub stack #${normalized.githubStackNumber}`
                  : "Stack map appears on GitHub once layer 2+ is linked.",
              ].join("\n"),
              ...(ticketId ? { notifyTicketId: ticketId } : {}),
            });
          }

          const layerPrUrl = normalized.prUrl;
          const layerBranch = normalized.branch;
          // Promote in-process once CI clears — do not wait for intake/review poll.
          const { waitForCiObservation } = await import("./ci.ts");
          let layerChecks = checks;
          if (layerChecks.outcome === "pending") {
            log.info("job", "Waiting for stack-layer CI before promote", {
              ticket: who,
              layer: stackLayer,
              prUrl: layerPrUrl,
            });
            layerChecks = await waitForCiObservation({
              ci,
              prUrl: layerPrUrl,
              initial: layerChecks,
              // Explicit wait opts ⇒ hermetic tests may force a pending→pass spin.
              ...(input.stackCiWait
                ? {
                    force: true,
                    ...(input.stackCiWait.attempts != null
                      ? { attempts: input.stackCiWait.attempts }
                      : {}),
                    ...(input.stackCiWait.delayMs != null
                      ? { delayMs: input.stackCiWait.delayMs }
                      : {}),
                  }
                : {}),
            });
            log.info("job", "Stack-layer CI wait finished", {
              ticket: who,
              layer: stackLayer,
              outcome: layerChecks.outcome,
              detail: layerChecks.detail.slice(0, 120),
            });
          }
          if (layerChecks.outcome === "pass") {
            await markStackLayerCiGreen({
              ticketId: stackId,
              layerIndex: stackLayer,
              prUrl: layerPrUrl,
              branch: layerBranch,
              ...(opened.agentId ? { agentId: opened.agentId } : {}),
              ...(opened.agentUrl ? { agentUrl: opened.agentUrl } : {}),
            });
            const { maybePromoteNextStackLayer } = await import(
              "./promoteStacks.ts"
            );
            const promoted = await maybePromoteNextStackLayer({
              ticketId: stackId,
              jev,
              coder,
              ci,
              memory,
              notifier,
            });
            if (!promoted.promoted) {
              const { maybeNotifyStackMergeGuide } = await import(
                "./stackMergeGuide.ts"
              );
              await maybeNotifyStackMergeGuide({
                ticketId: stackId,
                notifier,
              });
            }
          } else if (layerChecks.outcome === "fail") {
            log.warn("job", "Stack layer CI failed after wait — not promoting", {
              ticket: who,
              layer: stackLayer,
              detail: layerChecks.detail.slice(0, 160),
            });
          }
        } catch (error) {
          const err = error instanceof Error ? error.message : String(error);
          log.error("job", "Stack normalize / GitHub register failed", {
            ticket: who,
            err,
          });
          await maybeNotify({
            outcome: "needs_you",
            title: "GitHub stack setup failed",
            body: [
              `Ticket ${who} layer ${stackLayer}: could not normalize/register the GitHub stack.`,
              err.slice(0, 280),
              "",
              "No fake stack — fix auth/API or retry. PR may still be open as a lone PR.",
              opened.prUrl,
            ].join("\n"),
            ...(ticketId ? { notifyTicketId: ticketId } : {}),
          });
          // Fall back to recording the raw agent PR so we do not lose the work.
          await markStackLayerPrOpened({
            ticketId: stackId,
            layerIndex: stackLayer,
            prUrl: opened.prUrl,
            ...(opened.branch ? { branch: opened.branch } : {}),
            ...(opened.agentId ? { agentId: opened.agentId } : {}),
            ...(opened.agentUrl ? { agentUrl: opened.agentUrl } : {}),
          });
        }
      }

      if (!isDrain) await drainOldestQueued(input);
      return result;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      log.error("job", "Coder hit an error", {
        ticket: who,
        attempt,
        error: lastError,
      });
      // Hard failure mid-flight: next attempt starts clean if we never opened.
    }
  }

  const failed = await finish(
    "needs_you",
    `coder failed ${MAX_CODER_ATTEMPTS} times: ${lastError}`,
  );
  if (!isDrain) await drainOldestQueued(input);
  return failed;
}

/** After a coding slot frees, fill free slots from the priority queue (in parallel). */
async function drainOldestQueued(input: RunJobInput) {
  const maxSlots = (await getEffectiveSettings()).maxConcurrentCoders;
  const jobs = await input.memory.listJobs();
  const running = listActiveRunning(jobs);
  const free = maxSlots - running.length;
  if (free <= 0) return;

  const toStart: Array<JobRecord & { ticketId: string; repoUrl: string }> = [];
  const simulated = [...running];
  for (let i = 0; i < free; i++) {
    const next = pickNextQueued({ jobs, running: simulated });
    if (!next?.ticketId || !next.repoUrl) break;
    if (toStart.some((t) => t.ticketId === next.ticketId)) break;
    toStart.push({
      ...next,
      ticketId: next.ticketId,
      repoUrl: next.repoUrl,
    });
    simulated.push({ ...next, status: "running" });
  }
  if (toStart.length === 0) return;

  log.info("job", "Filling coder slots from the queue", {
    starting: toStart.map((j) => j.ticketId).join(","),
    free,
    maxSlots,
  });

  await Promise.all(
    toStart.map((next) =>
      runJob({
        ...input,
        eventId: `drain-${next.ticketId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        text: next.detail,
        repoUrl: next.repoUrl,
        ticketId: next.ticketId,
        isDrain: true,
      }),
    ),
  );
}
