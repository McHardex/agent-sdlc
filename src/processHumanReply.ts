/**
 * Shared handler for natural-language human replies (Telegram, Slack, …).
 * Transport delivers text → Judge judges → manager acts (resume / steer / clarify).
 */
import { inngest } from "./client.ts";
import type {
  CloudAgentCoderPort,
  JobRecord,
  MemoryPort,
  NotifierPort,
} from "./ports.ts";
import type { HumanReplyJudgment, JudgePort } from "./judge.ts";
import {
  appendThreadTurn,
  composeStillNeedsYouReply,
  decisionOnly,
} from "./humanReplyCompose.ts";
import { answerNeedsYouClarification } from "./factoryDeskAnswer.ts";
import {
  buildChatReplyNotify,
  buildDeskAckNotify,
  buildDismissNotify,
  buildNeedsYouNotify,
  buildWhichTicketNotify,
} from "./operatorNotify.ts";
import { resolveNeedsYouAsk } from "./needsYouAsk.ts";
import { grillSettledMarker } from "./ticketGrill.ts";
import { orientSettledMarker } from "./ticketOrient.ts";
import { wayfinderSettledMarker } from "./mattWayfinder.ts";
import { withJudgeSpendTicket } from "./judgeSpendContext.ts";
import { log } from "./log.ts";
import { handleBriefFollowUp } from "./processHumanReply/briefFollowUp.ts";
import { runManagerLoop } from "./managerDesk.ts";
import { tryGrillOrWayfinderContinue } from "./processHumanReply/resumeGates.ts";
import {
  isGitHubPrUrl,
  notifySimplePostPrCapExceeded,
  postPrCoderFollowUp,
} from "./postPrAutomatedCap.ts";
import { understandBriefChat } from "./briefChatUnderstand.ts";
import { getSpendBreakdown, waiveDailyBudget } from "./budget.ts";
import { setRunState } from "./workspace.ts";
import {
  AGENT_CAP_ASK,
  latestAgentIdForTicket,
  waiveCloudAgentCap,
} from "./cloudAgentLedger.ts";
import { rememberedCloudAgentBinding } from "./jobArchive.ts";
import { loadLastBrief } from "./lastBrief.ts";
import { appendBriefThread, loadBriefThread } from "./briefThread.ts";
import { answerFactoryInfo } from "./factorySchedule.ts";
import {
  buildTicketInquiry,
  formatTicketInquiryFacts,
} from "./ticketInquiry.ts";
import {
  carryBrief,
  claimedRunningJobs,
  isNeedsYouAskShell,
  latestJob,
  openNeedsYouJobs,
  repoForTicket,
  formatSpendFactsPlain,
  resolveCodingTaskText,
  steerableJobs,
  taskTextForTicket,
} from "./processHumanReply/shared.ts";
import {
  formatLocalJobMemory,
  looksLikeBareAck,
  looksLikeBudgetOverride,
  looksLikeFactoryStartIntent,
  looksLikeNeedsYouAnswer,
  looksLikeQuestion,
  looksLikeResumeNow,
  looksLikeResumePausedJob,
  looksLikeSyncPrRequest,
  localResumeJudgment,
  pickNeedsYouTicketForAnswer,
  pickNextPausedBudgetTicket,
} from "./notifierChatHeuristics.ts";
import { recallJournal } from "./journalRecall.ts";

export type ProcessHumanReplyInput = {
  text: string;
  source: "telegram" | "slack" | "webhook" | "test";
  memory: MemoryPort;
  judge: JudgePort;
  notifier: NotifierPort;
  /** Required for mid-run steer / followUp on an existing Cloud Agent. */
  coder?: CloudAgentCoderPort;
  modelId?: string;
  send?: (events: Parameters<typeof inngest.send>[0]) => Promise<unknown>;
  /** Button taps skip Judge — choice is already structured. */
  judgmentOverride?: HumanReplyJudgment;
};

export async function processHumanReply(
  input: ProcessHumanReplyInput,
): Promise<{ status: string; detail?: string }> {
  const text = input.text.trim();
  if (!text) {
    return { status: "ignored_empty" };
  }

  const jobs = await input.memory.listJobs();
  let open = openNeedsYouJobs(jobs);
  const claimed = claimedRunningJobs(jobs);

  log.info("human-reply", "Got a natural-language reply", {
    source: input.source,
    openNeedsYou: open.length,
    running: claimed.length,
    steerable: steerableJobs(jobs).length,
    preview: text.slice(0, 120),
    via: input.judgmentOverride ? "button" : "nl",
  });

  const judgment = input.judgmentOverride ?? null;
  if (!judgment) {
    const info = await answerFactoryInfo({ text, jobs });
    if (info) {
      await appendBriefThread({ human: text, assistant: info });
      const heading = info.split("\n")[0]?.trim().replace(/:$/, "") ?? "";
      const titled =
        heading.length > 0 && heading.length <= 42 && !/[.!?]/.test(heading);
      const ping = buildChatReplyNotify({
        title: titled ? heading : "Factory",
        reply: titled ? info.replace(/^[^\n]+\n+/, "") : info,
      });
      await input.notifier.notify({
        title: ping.title,
        body: ping.body,
        bodyIsHtml: true,
      });
      log.info("human-reply", "Answered from factory facts", {
        preview: text.slice(0, 80),
      });
      return { status: "factory_info" };
    }
  }

  let heuristicAnswerTicket: string | undefined;
  let localJudgment: HumanReplyJudgment | null = null;
  /** Production Telegram uses the tool loop. Tests keep the mocked desk classifier. */
  const skipLegacyDesk = !judgment && process.env.VITEST !== "true";

  if (skipLegacyDesk) {
    const shortAnswer = open.length > 0 && looksLikeNeedsYouAnswer(text);
    if (shortAnswer) {
      const threadEarly = await loadBriefThread().catch(() => ({
        turns: [],
        updatedAt: new Date().toISOString(),
        focusTicketId: undefined as string | undefined,
      }));
      localJudgment = localResumeJudgment({
        text,
        open,
        ...(threadEarly.focusTicketId
          ? { focusTicketId: threadEarly.focusTicketId }
          : {}),
      });
      heuristicAnswerTicket = localJudgment?.ticketId;
    } else {
      const managed = await runManagerLoop({
        text,
        jobs,
        memory: input.memory,
        notifier: input.notifier,
        source: input.source,
        openNeedsYou: open
          .map(
            (o) =>
              `${o.ticketId}: ${decisionOnly(o.detail).replace(/\s+/g, " ").slice(0, 160)}`,
          )
          .join("\n"),
        ...(input.coder ? { coder: input.coder } : {}),
        ...(input.modelId ? { modelId: input.modelId } : {}),
        ...(input.send ? { send: input.send } : {}),
      });
      if (managed.kind === "done") return managed.result;
      heuristicAnswerTicket = managed.ticketId;
    }
  }

  if (!skipLegacyDesk && !judgment && looksLikeBudgetOverride(text)) {
    await waiveDailyBudget();
    await setRunState("running");
    const pausedTicket = pickNextPausedBudgetTicket(jobs);
    return handleBriefFollowUp({
      text,
      jobs,
      memory: input.memory,
      notifier: input.notifier,
      source: input.source,
      ...(input.coder ? { coder: input.coder } : {}),
      ...(input.modelId ? { modelId: input.modelId } : {}),
      ...(input.send ? { send: input.send } : {}),
      preUnderstood: {
        understanding:
          "Operator waived the daily budget cap and wants coding to start now",
        action: "pickup_ticket",
        reply: "Daily cap waived for today — starting the ticket now.",
        ...(pausedTicket ? { ticketId: pausedTicket } : {}),
      },
    });
  }

  if (!skipLegacyDesk && !judgment && looksLikeResumePausedJob(text)) {
    const pausedTicket = pickNextPausedBudgetTicket(jobs);
    if (pausedTicket) {
      return handleBriefFollowUp({
        text,
        jobs,
        memory: input.memory,
        notifier: input.notifier,
        source: input.source,
        ...(input.coder ? { coder: input.coder } : {}),
        ...(input.modelId ? { modelId: input.modelId } : {}),
        ...(input.send ? { send: input.send } : {}),
        preUnderstood: {
          understanding: "Resume the ticket that is paused on budget",
          action: "pickup_ticket",
          ticketId: pausedTicket,
          reply: `Resuming ${pausedTicket}. Say "override" if budget blocks it.`,
        },
      });
    }
  }

  if (
    !skipLegacyDesk &&
    !judgment &&
    (looksLikeResumeNow(text) || looksLikeFactoryStartIntent(text))
  ) {
    return handleBriefFollowUp({
      text,
      jobs,
      memory: input.memory,
      notifier: input.notifier,
      source: input.source,
      ...(input.coder ? { coder: input.coder } : {}),
      ...(input.modelId ? { modelId: input.modelId } : {}),
      ...(input.send ? { send: input.send } : {}),
      preUnderstood: {
        understanding: "Start or resume the factory and run ticket intake",
        action: "run_intake",
        reply: "Checking labeled tickets.",
      },
    });
  }

  // No open needs_you → full manager desk (no auto-steer).
  if (!skipLegacyDesk && !judgment && open.length === 0) {
    if (looksLikeSyncPrRequest(text)) {
      return handleBriefFollowUp({
        text,
        jobs,
        memory: input.memory,
        notifier: input.notifier,
        source: input.source,
        ...(input.coder ? { coder: input.coder } : {}),
        ...(input.modelId ? { modelId: input.modelId } : {}),
        ...(input.send ? { send: input.send } : {}),
        preUnderstood: {
          understanding: "Sync GitHub PR state (open or merged) for this ticket",
          action: "sync_pr",
          reply: "Checking GitHub for PRs on this ticket.",
        },
      });
    }
    return handleBriefFollowUp({
      text,
      jobs,
      memory: input.memory,
      notifier: input.notifier,
      source: input.source,
      ...(input.coder ? { coder: input.coder } : {}),
      ...(input.modelId ? { modelId: input.modelId } : {}),
      ...(input.send ? { send: input.send } : {}),
    });
  }

  // Open needs_you: Manager classifies first — factory Q&A stays on the desk;
  // only answer_needs_you continues to Judge. High-confidence short answers
  // skip the LLM gate so "yes" / "1 yes 2 yes" never wander to the wrong ticket.
  if (!skipLegacyDesk && !judgment && open.length > 0) {
    const threadEarly = await loadBriefThread().catch(() => ({
      turns: [],
      updatedAt: new Date().toISOString(),
      focusTicketId: undefined as string | undefined,
    }));

    if (looksLikeFactoryStartIntent(text)) {
      return handleBriefFollowUp({
        text,
        jobs,
        memory: input.memory,
        notifier: input.notifier,
        source: input.source,
        ...(input.coder ? { coder: input.coder } : {}),
        ...(input.modelId ? { modelId: input.modelId } : {}),
        ...(input.send ? { send: input.send } : {}),
        preUnderstood: {
          understanding: "Start the factory and run ticket intake",
          action: "run_intake",
          reply: "Starting the factory and checking for new labeled tickets.",
        },
      });
    }

    if (
      looksLikeQuestion(text) &&
      !looksLikeNeedsYouAnswer(text) &&
      !looksLikeBareAck(text)
    ) {
      return handleBriefFollowUp({
        text,
        jobs,
        memory: input.memory,
        notifier: input.notifier,
        source: input.source,
        ...(input.coder ? { coder: input.coder } : {}),
        ...(input.modelId ? { modelId: input.modelId } : {}),
        ...(input.send ? { send: input.send } : {}),
      });
    }

    if (looksLikeSyncPrRequest(text)) {
      const syncTicket = preferNeedsYouFocus(open, threadEarly.focusTicketId);
      log.info("human-reply", "Heuristic sync_pr — desk links existing PR", {
        ticket: syncTicket ?? null,
        preview: text.slice(0, 80),
      });
      return handleBriefFollowUp({
        text,
        jobs,
        memory: input.memory,
        notifier: input.notifier,
        source: input.source,
        ...(input.coder ? { coder: input.coder } : {}),
        ...(input.modelId ? { modelId: input.modelId } : {}),
        ...(input.send ? { send: input.send } : {}),
        preUnderstood: {
          understanding: "Link existing open PR on GitHub to this ticket",
          action: "sync_pr",
          reply: "Looking up the open PR and linking it.",
          ...(syncTicket ? { ticketId: syncTicket } : {}),
        },
      });
    }

    if (looksLikeNeedsYouAnswer(text)) {
      heuristicAnswerTicket = pickNeedsYouTicketForAnswer(
        open,
        threadEarly.focusTicketId,
      );
      log.info("human-reply", "Heuristic needs_you answer — skip desk gate", {
        ticket: heuristicAnswerTicket ?? null,
        preview: text.slice(0, 80),
      });
      // Fall through to Judge (no desk Q&A).
    } else {
      const spend = await getSpendBreakdown().catch(() => null);
      const spendFacts = spend
        ? formatSpendFactsPlain(spend)
        : "(spend ledger unavailable)";
      const openNeedsYou = open
        .map(
          (o) =>
            `${o.ticketId}: ${decisionOnly(o.detail).replace(/\s+/g, " ").slice(0, 160)}`,
        )
        .join("\n");
      const brief = await loadLastBrief().catch(() => null);
      const items = brief?.items ?? [];
      const factoryLive = [
        `needs_you open: ${open.map((o) => o.ticketId).join(", ")}`,
        openNeedsYou,
      ].join("\n");
      const hinted = preferNeedsYouFocus(open, threadEarly.focusTicketId);
      try {
        const gate = await understandBriefChat({
          text,
          items,
          priorTurns: threadEarly.turns,
          openNeedsYou,
          spendFacts,
          factoryLive,
          ...(hinted ? { hintedTicketId: hinted } : {}),
          candidateTicketIds: open.map((o) => o.ticketId),
        });
        if (gate.action !== "answer_needs_you") {
          return handleBriefFollowUp({
            text,
            jobs,
            memory: input.memory,
            notifier: input.notifier,
            source: input.source,
            ...(input.coder ? { coder: input.coder } : {}),
            ...(input.modelId ? { modelId: input.modelId } : {}),
            ...(input.send ? { send: input.send } : {}),
            preUnderstood: gate,
          });
        }
      } catch (error) {
        log.warn("human-reply", "Desk gate failed — falling through to Judge", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  const judged =
    judgment ??
    localJudgment ??
    (await withJudgeSpendTicket(
      heuristicAnswerTicket ||
        (open.length === 1 ? open[0]!.ticketId : undefined),
      async () => {
        const memoryFacts = [
          formatLocalJobMemory(jobs, open),
          await recallJournal({ query: text, limit: 6 }).catch(() => ""),
        ]
          .filter(Boolean)
          .join("\n\n");
        return input.judge.judgeHumanReply({
          text,
          openNeedsYou: open,
          memoryFacts,
        });
      },
    ));
  const ticketId =
    judged.ticketId ||
    heuristicAnswerTicket ||
    (open.length === 1 ? open[0]!.ticketId : undefined);

  if (
    open.length === 0 &&
    ticketId &&
    input.judgmentOverride &&
    (judged.action === "resume_coding" || judged.action === "dismiss")
  ) {
    const job = latestJob(jobs, ticketId);
    open = [
      {
        ticketId,
        detail: job?.detail ?? text,
        ...(job?.repoUrl ? { repoUrl: job.repoUrl } : {}),
        ...(job?.agentId ? { agentId: job.agentId } : {}),
        ...(job?.agentUrl ? { agentUrl: job.agentUrl } : {}),
      },
    ];
  }

  log.info("human-reply", "Judge judged the reply", {
    action: judged.action,
    ticket: ticketId ?? null,
    reason: judged.reason,
    via: input.judgmentOverride ? "button" : localJudgment ? "local" : "nl",
  });

  if (open.length === 0) {
    return handleBriefFollowUp({
      text,
      jobs,
      memory: input.memory,
      notifier: input.notifier,
      source: input.source,
      ...(input.coder ? { coder: input.coder } : {}),
      ...(input.modelId ? { modelId: input.modelId } : {}),
      ...(input.send ? { send: input.send } : {}),
    });
  }
  if (judged.action === "ignore") {
    return { status: "ignored", detail: judged.reason };
  }

  if (!ticketId) {
    const ping = buildWhichTicketNotify({
      ticketIds: open.map((item) => item.ticketId),
      draft:
        "You have more than one open question. Tap a ticket, or reply with the full id.",
    });
    await input.notifier.notify({
      title: ping.title,
      body: ping.body,
      bodyIsHtml: true,
      ...(ping.ticketId ? { ticketId: ping.ticketId } : {}),
      ...(ping.choices?.length ? { choices: ping.choices } : {}),
    });
    return { status: "need_ticket_id" };
  }

  const eventId = `${input.source}-reply-${ticketId}-${Date.now()}`;
  const prior = open.find((item) => item.ticketId === ticketId);
  const job = latestJob(jobs, ticketId);

  if (judged.action === "dismiss") {
    await input.memory.saveJob({
      eventId,
      status: "ignored_noise",
      detail: `human dismissed: ${text.slice(0, 200)}`,
      createdAt: new Date().toISOString(),
      ticketId,
    });
    const stop = buildDismissNotify({
      ticketId,
      note: judged.note || text,
    });
    await input.notifier.notify({
      title: stop.title,
      body: stop.body,
      bodyIsHtml: true,
      ticketId,
    });
    return { status: "dismissed", detail: ticketId };
  }

  if (
    judged.action === "still_needs_you" ||
    judged.action === "human_question"
  ) {
    const priorDetail = prior?.detail ?? text.slice(0, 240);
    const decision = decisionOnly(priorDetail);
    let managerText: string;
    if (judged.action === "human_question") {
      let ticketFacts: string | undefined;
      try {
        const facts = await buildTicketInquiry({
          ticketId,
          jobs,
        });
        ticketFacts = formatTicketInquiryFacts(facts);
      } catch {
        ticketFacts = undefined;
      }
      const spend = await getSpendBreakdown().catch(() => null);
      const spendFacts = spend ? formatSpendFactsPlain(spend) : undefined;
      managerText = await answerNeedsYouClarification({
        question: text,
        ticketId,
        decision,
        ...(ticketFacts ? { ticketFacts } : {}),
        ...(spendFacts ? { spendFacts } : {}),
        factoryLive: `needs_you open on ${ticketId}`,
      });
    } else {
      managerText = composeStillNeedsYouReply(priorDetail);
    }
    const nextDetail =
      judged.action === "human_question"
        ? appendThreadTurn(priorDetail, text, managerText)
        : priorDetail;

    await input.memory.saveJob({
      eventId,
      status: "needs_you",
      detail: nextDetail,
      createdAt: new Date().toISOString(),
      ticketId,
      ...carryBrief(prior ?? job),
      ...(prior?.repoUrl ? { repoUrl: prior.repoUrl } : {}),
      ...(job?.agentId ? { agentId: job.agentId } : {}),
      ...(job?.agentUrl ? { agentUrl: job.agentUrl } : {}),
      ...(job?.branch ? { branch: job.branch } : {}),
      ...(job?.activeRunId ? { activeRunId: job.activeRunId } : {}),
    });

    const openAsk = decisionOnly(nextDetail);
    const ping = buildNeedsYouNotify({
      ticketId,
      ask: openAsk,
      taskPreview: taskTextForTicket(jobs, ticketId, openAsk),
      ...(job?.summary ? { summary: job.summary } : {}),
      ...(job?.blurb ? { context: job.blurb } : {}),
      ...(job?.repoUrl || prior?.repoUrl
        ? { repoUrl: job?.repoUrl || prior?.repoUrl }
        : {}),
      agentUrl: job?.agentUrl,
      prUrl: job?.status === "pr_opened" ? job.detail : undefined,
    });
    if (judged.action === "human_question") {
      const chat = buildChatReplyNotify({
        title: `Re · ${ticketId}`,
        ticketId,
        reply: managerText.trim(),
      });
      await input.notifier.notify({
        title: chat.title,
        body: chat.body,
        bodyIsHtml: true,
        ticketId,
      });
    } else {
      await input.notifier.notify({
        title: ping.title,
        body: ping.body,
        bodyIsHtml: true,
        ticketId,
        ...(ping.choices?.length ? { choices: ping.choices } : {}),
      });
    }
    return { status: judged.action, detail: ticketId };
  }

  const remembered = rememberedCloudAgentBinding(jobs, ticketId);
  const ledgerAgent = await latestAgentIdForTicket(ticketId);
  const agentId =
    job?.agentId || prior?.agentId || remembered.agentId || ledgerAgent;
  const repoUrl =
    repoForTicket(jobs, ticketId) ||
    prior?.repoUrl ||
    job?.repoUrl;
  const priorDetailEarly = prior?.detail ?? job?.detail ?? "";
  const setupBlocked = /^##\s*Setup blocked\b/im.test(priorDetailEarly);

  // Setup-blocked retries must start a fresh Cloud Agent. The old one is
  // archived or never created — steering it throws agent_archived.
  if (agentId && input.coder && !setupBlocked) {
    const answer = judged.note?.trim() || text;
    const steerText = [
      "Human decision for the open question:",
      decisionOnly(prior?.detail ?? ""),
      "",
      answer,
      "",
      "Continue the work with this guidance. Do not invent further product preferences.",
    ].join("\n");

    try {
      const steered = await input.coder.steer({ agentId, text: steerText });
      await input.memory.saveJob({
        eventId,
        status: "running",
        detail: taskTextForTicket(
          jobs,
          ticketId,
          decisionOnly(prior?.detail ?? text),
        ),
        createdAt: new Date().toISOString(),
        ticketId,
        ...carryBrief(prior ?? job),
        ...(repoUrl ? { repoUrl } : {}),
        agentId,
        ...(job?.agentUrl ? { agentUrl: job.agentUrl } : {}),
        ...(job?.branch ? { branch: job.branch } : {}),
      });
      const steeredPing = buildDeskAckNotify({
        kind: "Steered",
        ticketId,
        lead: `${steered.delivery}: using your answer.`,
        next: "I'll ping when there is a PR or another question.",
      });
      await input.notifier.notify({
        title: steeredPing.title,
        body: steeredPing.body,
        bodyIsHtml: true,
        ticketId,
      });
      return { status: "steered", detail: ticketId };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (job?.branch && repoUrl) {
        const prUrl = isGitHubPrUrl(job.detail) ? job.detail.trim() : undefined;
        try {
        const followResult = await postPrCoderFollowUp({
          memory: input.memory,
          coder: input.coder,
          source: input.source,
          eventTag: `steer-fallback-${ticketId}`,
          ticketId,
          followUp: {
            repoUrl,
            branch: job.branch,
            comment: steerText,
            agentId,
            ...(prUrl ? { prUrl } : {}),
            ...(input.modelId ? { modelId: input.modelId } : {}),
          },
        });
        if (!followResult.ok) {
          return notifySimplePostPrCapExceeded({
            notifier: input.notifier,
            ticketId,
            used: followResult.used,
            cap: followResult.cap,
          });
        }
        await input.memory.saveJob({
          eventId,
          status: "running",
          detail: taskTextForTicket(
            jobs,
            ticketId,
            decisionOnly(prior?.detail ?? text),
          ),
          createdAt: new Date().toISOString(),
          ticketId,
          ...carryBrief(prior ?? job),
          repoUrl,
          agentId,
          branch: job.branch,
          ...(job.agentUrl ? { agentUrl: job.agentUrl } : {}),
        });
        const followPing = buildDeskAckNotify({
          kind: "Follow-up",
          ticketId,
          lead: `Steer unavailable (${message.slice(0, 80)}); sent a follow-up run instead.`,
          next: "I'll ping when there is a PR or another question.",
        });
        await input.notifier.notify({
          title: followPing.title,
          body: followPing.body,
          bodyIsHtml: true,
          ticketId,
        });
        return { status: "followed_up", detail: ticketId };
        } catch (followErr) {
          const followMsg =
            followErr instanceof Error ? followErr.message : String(followErr);
          log.warn("human-reply", "Follow-up failed; falling back to fresh run", {
            ticket: ticketId,
            error: followMsg.slice(0, 180),
          });
        }
      }
      log.warn("human-reply", "Steer failed; falling back to resume queue", {
        ticket: ticketId,
        error: message,
      });
    }
  }

  if (!repoUrl) {
    const missing = buildDeskAckNotify({
      kind: "Can't resume",
      ticketId,
      lead: "No coding repo is on file for this ticket.",
      next: "Set the profile repo in Operator, or reopen the ticket from intake.",
    });
    await input.notifier.notify({
      title: missing.title,
      body: missing.body,
      bodyIsHtml: true,
      ticketId,
    });
    return { status: "missing_repo", detail: ticketId };
  }

  const priorDetail = prior?.detail ?? "";
  const priorWasGrill = /##\s*Grill\b/i.test(priorDetail);
  const priorWasOrient = /##\s*Orient\b/i.test(priorDetail);
  const priorWasSetup = /^##\s*Setup blocked\b/im.test(priorDetail);
  const priorWasDecision = /^##\s*Decision\b/im.test(priorDetail);
  const humanAnswer = judged.note?.trim() || text;
  const baseTask = await resolveCodingTaskText({
    jobs,
    ticketId,
    fallback: decisionOnly(priorDetail),
  });
  const conversation = [priorDetail, "", "## Human answer", humanAnswer].join(
    "\n",
  );

  const priorWasWayfinder = /##\s*Wayfinder\b/i.test(priorDetail);

  // Orient / Setup blocked are not multi-round grill continues.
  const gateResult =
    priorWasOrient || priorWasSetup
      ? null
      : await tryGrillOrWayfinderContinue({
          eventId,
          ticketId,
          repoUrl,
          baseTask,
          conversation,
          priorDetail,
          priorWasGrill,
          priorWasWayfinder,
          jobs,
          prior,
          job,
          memory: input.memory,
          notifier: input.notifier,
        });
  if (gateResult) {
    return gateResult;
  }

  // Never append needs_you shells into the coder prompt — only the real ticket + answer.
  const codingText = [
    baseTask,
    !isNeedsYouAskShell(priorDetail) && priorDetail.includes("## Thread")
      ? `\n${priorDetail.slice(priorDetail.indexOf("## Thread"))}`
      : "",
    "",
    "## Human answer",
    priorWasSetup
      ? `${humanAnswer}\n(Operator asked to retry after fixing Cloud Agent setup/billing/auth.)`
      : humanAnswer,
    priorWasOrient ? orientSettledMarker() : "",
    priorWasGrill ? grillSettledMarker() : "",
    priorWasWayfinder ? wayfinderSettledMarker() : "",
  ]
    .filter(Boolean)
    .join("\n");

  if (AGENT_CAP_ASK.test(priorDetail)) {
    await waiveCloudAgentCap(ticketId);
  }

  await input.memory.saveJob({
    eventId: `${eventId}-clear`,
    status: "abandoned",
    detail: `human replied — resuming (${judged.reason})`,
    createdAt: new Date().toISOString(),
    ticketId,
    repoUrl,
    ...(agentId ? { agentId } : {}),
    ...(remembered.branch || job?.branch
      ? { branch: remembered.branch ?? job?.branch }
      : {}),
    ...(remembered.agentUrl || job?.agentUrl
      ? { agentUrl: remembered.agentUrl ?? job?.agentUrl }
      : {}),
  });

  const send = input.send ?? ((events) => inngest.send(events));
  await send({
    name: "worker/ticket.received",
    data: {
      text: codingText,
      repoUrl,
      ticketId,
    },
  });

  const resumePing = buildDeskAckNotify({
    kind: priorWasSetup ? "Retry" : "Resuming",
    ticketId,
    lead: priorWasSetup
      ? "Retrying coding on the real ticket."
      : priorWasDecision || priorWasGrill || priorWasOrient
        ? "Continuing with your answer."
        : "Continuing coding with your reply.",
    next: "I'll ping only if something needs you again, or when a PR is ready.",
  });
  await input.notifier.notify({
    title: resumePing.title,
    body: resumePing.body,
    bodyIsHtml: true,
    ticketId,
  });

  return { status: "resumed", detail: ticketId };
}

/**
 * When several needs_you are open, prefer Grill/Decision over Setup blocked
 * so short yes/product answers don't stick to a stale billing focus.
 */
export function preferNeedsYouFocus(
  open: JobRecord[],
  focusTicketId?: string,
): string | undefined {
  if (open.length === 0) return focusTicketId;
  if (open.length === 1) return open[0]!.ticketId;
  if (focusTicketId && open.some((o) => o.ticketId === focusTicketId)) {
    const focused = open.find((o) => o.ticketId === focusTicketId)!;
    // Stale setup-blocked focus loses to an open Grill/Decision.
    const isSetup = /##\s*Setup blocked\b/i.test(focused.detail);
    const productWait = open.find((o) =>
      /^##\s*(Grill|Decision|Orient|Wayfinder)\b/im.test(o.detail),
    );
    if (isSetup && productWait?.ticketId) return productWait.ticketId;
    return focusTicketId;
  }
  const productWait = open.find((o) =>
    /^##\s*(Grill|Decision|Orient|Wayfinder)\b/im.test(o.detail),
  );
  return productWait?.ticketId ?? open[0]?.ticketId;
}
