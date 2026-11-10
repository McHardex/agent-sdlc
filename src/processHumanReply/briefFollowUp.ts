import type { CloudAgentCoderPort, JobRecord, MemoryPort, NotifierPort } from "../ports.ts";
import { isStaleJob, latestByTicketId } from "../jobState.ts";
import { appendBriefThread, loadBriefThread } from "../briefThread.ts";
import { buildFactoryStatusBody } from "../factoryStatus.ts";
import {
  answerFactoryQuestion,
  plainStatusFacts,
} from "../factoryDeskAnswer.ts";
import { loadLastBrief, resolveBriefItem } from "../lastBrief.ts";
import {
  understandBriefChat,
  type BriefChatUnderstanding,
} from "../briefChatUnderstand.ts";
import {
  getSpendBreakdown,
  isDailyBudgetWaived,
  waiveDailyBudget,
} from "../budget.ts";
import { setRunState } from "../workspace.ts";
import { log } from "../log.ts";
import { isGitHubPrUrl } from "../postPrAutomatedCap.ts";
import { thinInquiryChoices } from "../needsYouChoices.ts";
import { buildChatReplyNotify } from "../operatorNotify.ts";
import {
  answerTicketQuestion,
  buildTicketInquiry,
  deskCandidateTicketIds,
  formatTicketInquiryFacts,
  inquiryFactsAreThin,
} from "../ticketInquiry.ts";
import { askWhichTicket, resolveDeskTicketOrAsk } from "./deskAskWhich.ts";
import {
  deskClosePr,
  deskCommentPr,
  deskOrientTicket,
  deskPickupTicket,
  deskPrioritizeTicket,
  deskRunIntake,
  deskSyncPr,
  deskUnarchiveTicket,
  type DeskSend,
} from "./deskActions.ts";
import { continueBriefPr } from "./deskMutate.ts";
import { formatSpendFactsPlain } from "./shared.ts";
import {
  looksLikeBareAck,
  looksLikeBudgetOverride,
  looksLikeQuestion,
  looksLikeSyncPrRequest,
  pickNextPausedBudgetTicket,
} from "../notifierChatHeuristics.ts";

/**
 * Idle / mid-run Notifier chat: classify → overview / inquiry / mutate / run-actions.
 * Every freeform answer goes through Manager LLM + live facts (no template board).
 * needs_you decisions stay on the Judge path above.
 * Never auto-steers the live Cloud Agent for questions.
 */
export async function handleBriefFollowUp(input: {
  text: string;
  jobs: JobRecord[];
  memory: MemoryPort;
  notifier: NotifierPort;
  coder?: CloudAgentCoderPort;
  modelId?: string;
  source: string;
  send?: DeskSend;
  /** When processHumanReply already classified (needs_you gate). */
  preUnderstood?: BriefChatUnderstanding;
}): Promise<{ status: string; detail?: string }> {
  const brief = await loadLastBrief();
  const items = brief?.items ?? [];
  const briefTicketIds = items.map((i) => i.ticketId);
  const thread = await loadBriefThread();
  const bound =
    (items.length ? resolveBriefItem(input.text, items) : undefined) ??
    (thread.focusTicketId
      ? items.find((i) => i.ticketId === thread.focusTicketId)
      : undefined);
  const hintTicketId = bound?.ticketId ?? thread.focusTicketId;
  const candidates = deskCandidateTicketIds(input.jobs, briefTicketIds);
  const factoryLive = summarizeFactoryLive(input.jobs, hintTicketId);
  const spendFacts = await formatSpendFacts();

  const { listStackedPrManifests } = await import("../stackedPrs.ts");
  const { summarizeStackedPrsForAsk } = await import("../stackedPrMergeGuide.ts");
  const stackFacts = summarizeStackedPrsForAsk(await listStackedPrManifests());

  let ticketFacts: string | undefined;
  if (hintTicketId) {
    try {
      const facts = await buildTicketInquiry({
        ticketId: hintTicketId,
        jobs: input.jobs,
        stackNote: stackFacts.slice(0, 400),
      });
      ticketFacts = formatTicketInquiryFacts(facts);
    } catch {
      ticketFacts = undefined;
    }
  }

  const understood =
    input.preUnderstood ??
    (await understandBriefChat({
      text: input.text,
      items,
      priorTurns: thread.turns,
      factoryLive,
      stackFacts,
      spendFacts,
      ...(ticketFacts ? { ticketFacts } : {}),
      ...(hintTicketId ? { hintedTicketId: hintTicketId } : {}),
      ...(candidates.length ? { candidateTicketIds: candidates } : {}),
    }));

  let action = understood.action === "answer_needs_you"
    ? "ticket_question"
    : understood.action;
  let ticketId = understood.ticketId || hintTicketId;

  // Deterministic overrides — today's chats showed the LLM mis-routing these.
  if (looksLikeBareAck(input.text)) {
    action = "ignore";
  } else if (looksLikeSyncPrRequest(input.text) && action !== "close_pr") {
    action = "sync_pr";
  } else if (looksLikeQuestion(input.text) && action === "orient_ticket") {
    action = "ticket_question";
  } else if (
    looksLikeQuestion(input.text) &&
    (action === "coding_instruction" || action === "answer_needs_you")
  ) {
    action = "ticket_question";
  } else if (looksLikeBudgetOverride(input.text)) {
    action = "pickup_ticket";
    if (!ticketId) {
      ticketId = pickNextPausedBudgetTicket(input.jobs);
    }
  }

  if (action === "pickup_ticket" && looksLikeBudgetOverride(input.text)) {
    if (!(await isDailyBudgetWaived())) {
      await waiveDailyBudget();
    }
    await setRunState("running");
  }

  if (action === "ask_which_ticket") {
    return askWhichTicket({
      text: input.text,
      ticketIds: understood.candidateTicketIds?.length
        ? understood.candidateTicketIds
        : candidates.length
          ? candidates
          : briefTicketIds,
      notifier: input.notifier,
      draft: understood.reply,
    });
  }

  // Ambiguous coding / question / ticket run-action with several candidates → ask which (2A).
  // Single obvious candidate is auto-picked below via resolveDeskTicketOrAsk.
  const needsTicketAction =
    action === "coding_instruction" ||
    action === "ticket_question" ||
    action === "pickup_ticket" ||
    action === "prioritize_ticket" ||
    action === "close_pr" ||
    action === "comment_pr" ||
    action === "sync_pr" ||
    action === "unarchive_ticket" ||
    action === "orient_ticket";
  if (!ticketId && needsTicketAction && candidates.length > 1) {
    return askWhichTicket({
      text: input.text,
      ticketIds: candidates,
      notifier: input.notifier,
      draft: understood.reply,
    });
  }

  log.info("human-reply", "Chat turn", {
    action,
    ticket: ticketId ?? null,
    understanding: understood.understanding.slice(0, 160),
  });

  if (action === "run_intake") {
    return deskRunIntake({
      text: input.text,
      memory: input.memory,
      notifier: input.notifier,
      ...(input.send ? { send: input.send } : {}),
    });
  }

  if (action === "orient_ticket") {
    return deskOrientTicket({
      text: input.text,
      ...(ticketId ? { ticketId } : {}),
      candidates,
      briefTicketIds,
      jobs: input.jobs,
      memory: input.memory,
      notifier: input.notifier,
      draft: understood.reply,
    });
  }

  if (action === "pickup_ticket") {
    return deskPickupTicket({
      text: input.text,
      ...(ticketId ? { ticketId } : {}),
      candidates,
      briefTicketIds,
      jobs: input.jobs,
      memory: input.memory,
      notifier: input.notifier,
      ...(input.send ? { send: input.send } : {}),
      draft: understood.reply,
    });
  }

  if (action === "prioritize_ticket") {
    return deskPrioritizeTicket({
      text: input.text,
      ...(ticketId ? { ticketId } : {}),
      candidates,
      briefTicketIds,
      jobs: input.jobs,
      memory: input.memory,
      notifier: input.notifier,
      ...(input.send ? { send: input.send } : {}),
      draft: understood.reply,
    });
  }

  if (action === "close_pr") {
    return deskClosePr({
      text: input.text,
      ...(ticketId ? { ticketId } : {}),
      candidates,
      briefTicketIds,
      jobs: input.jobs,
      memory: input.memory,
      notifier: input.notifier,
      draft: understood.reply,
    });
  }

  if (action === "sync_pr") {
    return deskSyncPr({
      text: input.text,
      ...(ticketId ? { ticketId } : {}),
      candidates,
      briefTicketIds,
      jobs: input.jobs,
      memory: input.memory,
      notifier: input.notifier,
      draft: understood.reply,
    });
  }

  if (action === "comment_pr") {
    return deskCommentPr({
      text: input.text,
      ...(ticketId ? { ticketId } : {}),
      candidates,
      briefTicketIds,
      jobs: input.jobs,
      notifier: input.notifier,
      ...(understood.prComment ? { prComment: understood.prComment } : {}),
      draft: understood.reply,
    });
  }

  if (action === "unarchive_ticket") {
    return deskUnarchiveTicket({
      text: input.text,
      ...(ticketId ? { ticketId } : {}),
      candidates,
      briefTicketIds,
      memory: input.memory,
      notifier: input.notifier,
      draft: understood.reply,
    });
  }

  if (action === "overview_status") {
    return notifyFactoryLlmAnswer({
      ...input,
      factoryLive,
      spendFacts,
      stackFacts,
      draftReply: understood.reply,
      understanding: understood.understanding,
    });
  }

  if (action === "ignore") {
    const reply =
      understood.reply.trim() ||
      (await answerFactoryQuestion({
        question: input.text,
        factoryLive,
        spendFacts,
        stackFacts,
        draftReply: "Nothing needed from you right now.",
      }));
    await appendBriefThread({
      ...(ticketId ? { focusTicketId: ticketId, clearPendingPick: true } : {}),
      human: input.text,
      assistant: reply,
    });
    const ping = buildChatReplyNotify({
      title: ticketId ? `Re · ${ticketId}` : "Factory",
      reply,
      ...(ticketId ? { ticketId } : {}),
    });
    await input.notifier.notify({
      title: ping.title,
      body: ping.body,
      bodyIsHtml: true,
      ...(ticketId ? { ticketId } : {}),
    });
    return {
      status: "chat_ignore",
      detail: ticketId ?? understood.understanding.slice(0, 80),
    };
  }

  if (action === "coding_instruction") {
    const resolved = await resolveDeskTicketOrAsk({
      text: input.text,
      ...(ticketId ? { ticketId } : {}),
      candidates,
      briefTicketIds,
      notifier: input.notifier,
      draft: understood.reply,
      allowSinglePick: true,
    });
    if (resolved.kind === "ask") return resolved.result;
    ticketId = resolved.ticketId;
    const waiting = latestByTicketId(input.jobs).get(ticketId);
    if (
      waiting?.status === "needs_you" &&
      /^##\s*(Grill|Decision|Orient|Wayfinder)\b/im.test(waiting.detail)
    ) {
      // Misclassified product answer — don't say "no branch"; tell them how to finish the wait.
      const reply =
        understood.reply.trim() ||
        `That ticket is still waiting on Grill/Decision — reply on the open needs_you ping (yes = accept recommended). Once it clears, I can take coding instructions.`;
      await appendBriefThread({
        focusTicketId: ticketId,
        clearPendingPick: true,
        human: input.text,
        assistant: reply,
      });
      const ping = buildChatReplyNotify({
        title: `Re · ${ticketId}`,
        reply,
        ticketId,
      });
      await input.notifier.notify({
        title: ping.title,
        body: ping.body,
        bodyIsHtml: true,
        ticketId,
      });
      return { status: "needs_you_pending", detail: ticketId };
    }
    const item = items.find((i) => i.ticketId === ticketId) ?? bound;
    return continueBriefPr({
      text: input.text,
      note: understood.coderInstruction ?? input.text,
      ticketId,
      jobs: input.jobs,
      memory: input.memory,
      notifier: input.notifier,
      source: input.source,
      ackBody: understood.reply,
      ...(item ? { item } : {}),
      ...(input.coder ? { coder: input.coder } : {}),
      ...(input.modelId ? { modelId: input.modelId } : {}),
    });
  }

  // ticket_question — sidecar inquiry, never steer.
  // Manager already classified; only ask-which when this action needs a ticket.
  if (
    !ticketId &&
    action === "ticket_question" &&
    (candidates.length > 0 || briefTicketIds.length > 0)
  ) {
    const resolved = await resolveDeskTicketOrAsk({
      text: input.text,
      candidates,
      briefTicketIds,
      notifier: input.notifier,
      draft: understood.reply,
      allowSinglePick: true,
    });
    if (resolved.kind === "ask") return resolved.result;
    ticketId = resolved.ticketId;
  }

  if (ticketId) {
    const facts = await buildTicketInquiry({
      ticketId,
      jobs: input.jobs,
      stackNote: stackFacts.slice(0, 400),
    });
    const reply = await answerTicketQuestion({
      question: input.text,
      facts,
      draftReply: understood.reply,
    });
    await appendBriefThread({
      focusTicketId: ticketId,
      clearPendingPick: true,
      human: input.text,
      assistant: reply,
    });
    const thin = inquiryFactsAreThin(facts);
    const otherIds = candidates.filter((id) => id !== ticketId);
    {
      const ping = buildChatReplyNotify({
        title: `Re · ${ticketId}`,
        reply,
        ticketId,
        ...(thin
          ? { choices: thinInquiryChoices({ otherTicketIds: otherIds }) }
          : {}),
      });
      await input.notifier.notify({
        title: ping.title,
        body: ping.body,
        bodyIsHtml: true,
        ticketId,
        ...(ping.choices?.length ? { choices: ping.choices } : {}),
      });
    }
    return { status: "chat_reply", detail: ticketId };
  }

  return notifyFactoryLlmAnswer({
    ...input,
    factoryLive,
    spendFacts,
    stackFacts,
    draftReply: understood.reply,
    understanding: understood.understanding,
  });
}

async function notifyFactoryLlmAnswer(input: {
  text: string;
  memory: MemoryPort;
  notifier: NotifierPort;
  factoryLive: string;
  spendFacts: string;
  stackFacts: string;
  draftReply?: string;
  understanding?: string;
}): Promise<{ status: string; detail?: string }> {
  const statusBody = await buildFactoryStatusBody(input.memory);
  const reply = await answerFactoryQuestion({
    question: input.text,
    factoryLive: input.factoryLive,
    spendFacts: input.spendFacts,
    stackFacts: input.stackFacts,
    statusFacts: plainStatusFacts(statusBody.body),
    ...(input.draftReply ? { draftReply: input.draftReply } : {}),
  });
  await appendBriefThread({
    human: input.text,
    assistant: reply,
  });
  {
    const ping = buildChatReplyNotify({
      title: "Factory",
      reply,
    });
    await input.notifier.notify({
      title: ping.title,
      body: ping.body,
      bodyIsHtml: true,
    });
  }
  return {
    status: "chat_reply",
    detail: input.understanding?.slice(0, 80) ?? statusBody.title,
  };
}

async function formatSpendFacts(): Promise<string> {
  try {
    return formatSpendFactsPlain(await getSpendBreakdown());
  } catch {
    return "(spend ledger unavailable)";
  }
}

function summarizeFactoryLive(jobs: JobRecord[], focusTicketId?: string): string {
  const latest = [...latestByTicketId(jobs).values()];
  const running = latest.filter(
    (j) => j.status === "running" && !isStaleJob(j) && j.ticketId,
  );
  const queued = latest.filter(
    (j) => j.status === "queued" && !isStaleJob(j) && j.ticketId,
  );
  const needsYou = latest.filter(
    (j) => j.status === "needs_you" && j.ticketId,
  );
  const focus = focusTicketId
    ? latest.find((j) => j.ticketId === focusTicketId)
    : undefined;
  const lines = [
    `Running now: ${
      running.length
        ? running
            .map(
              (j) =>
                `${j.ticketId}${j.agentId ? " (coder live)" : " (starting / no agentId yet)"}`,
            )
            .join(", ")
        : "none"
    }`,
    `Queued (waiting for a free cloud agent seat): ${
      queued.length ? queued.map((j) => j.ticketId).join(", ") : "none"
    }`,
    `Waiting on you (needs_you): ${
      needsYou.length
        ? needsYou
            .map(
              (j) =>
                `${j.ticketId}` +
                (j.detail ? ` — ${j.detail.replace(/\s+/g, " ").slice(0, 120)}` : ""),
            )
            .join("; ")
        : "none"
    }`,
  ];
  if (running.some((j) => !j.agentId)) {
    lines.push(
      "Note: a running job with no agentId is stuck/starting and can block the queue.",
    );
  }
  if (focus) {
    lines.push(
      `Focus ticket ${focus.ticketId}: status=${focus.status}` +
        (isGitHubPrUrl(focus.detail) ? ` detail=${focus.detail}` : ""),
    );
  }
  return lines.join("\n");
}
