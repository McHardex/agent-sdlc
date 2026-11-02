/**
 * Shared handler for natural-language human replies (Telegram, Slack, …).
 * Transport delivers text → Judge judges → manager acts (resume / steer / clarify).
 */
import { inngest } from "./client.ts";
import type { CloudAgentCoderPort, MemoryPort, NotifierPort } from "./ports.ts";
import type { HumanReplyJudgment, JudgePort } from "./judge.ts";
import {
  appendThreadTurn,
  composeHumanQuestionReply,
  composeStillNeedsYouReply,
  decisionOnly,
} from "./humanReplyCompose.ts";
import { needsYouChoices } from "./needsYouChoices.ts";
import { buildNeedsYouNotify } from "./needsYouNotify.ts";
import { grillSettledMarker } from "./ticketGrill.ts";
import { wayfinderSettledMarker } from "./mattWayfinder.ts";
import { withJudgeSpendTicket } from "./judgeSpendContext.ts";
import { log } from "./log.ts";
import { handleBriefFollowUp } from "./processHumanReply/briefFollowUp.ts";
import { tryGrillOrWayfinderContinue } from "./processHumanReply/resumeGates.ts";
import {
  isGitHubPrUrl,
  notifySimplePostPrCapExceeded,
  postPrCoderFollowUp,
} from "./postPrAutomatedCap.ts";
import {
  carryBrief,
  claimedRunningJobs,
  latestJob,
  openNeedsYouJobs,
  repoForTicket,
  steerableJobs,
  taskTextForTicket,
} from "./processHumanReply/shared.ts";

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
  const steerable = steerableJobs(jobs);
  const claimed = claimedRunningJobs(jobs);

  log.info("human-reply", "Got a natural-language reply", {
    source: input.source,
    openNeedsYou: open.length,
    running: claimed.length,
    steerable: steerable.length,
    preview: text.slice(0, 120),
    via: input.judgmentOverride ? "button" : "nl",
  });

  const judgment =
    input.judgmentOverride ??
    null;

  if (!judgment && open.length === 0 && steerable.length === 1 && input.coder) {
    const job = steerable[0]!;
    const ticketId = job.ticketId!;
    const steerText = [
      "Human steering note (mid-run):",
      text,
      "",
      "Apply this guidance on the current task. Do not invent further product preferences.",
    ].join("\n");
    try {
      const steered = await input.coder.steer({
        agentId: job.agentId!,
        text: steerText,
      });
      await input.memory.saveJob({
        eventId: `${input.source}-steer-${ticketId}-${Date.now()}`,
        status: "running",
        detail: taskTextForTicket(jobs, ticketId, job.detail),
        createdAt: new Date().toISOString(),
        ticketId,
        ...(job.repoUrl ? { repoUrl: job.repoUrl } : {}),
        agentId: job.agentId,
        ...(job.agentUrl ? { agentUrl: job.agentUrl } : {}),
        ...(job.branch ? { branch: job.branch } : {}),
      });
      await input.notifier.notify({
        title: "Steered the coder",
        body: `${ticketId}\n${steered.delivery}: using your note.`,
      });
      return { status: "steered", detail: ticketId };
    } catch (error) {
      log.warn("human-reply", "Mid-run steer failed — falling back to chat", {
        ticket: ticketId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (!judgment) {
    if (open.length === 0 && claimed.length > 0 && steerable.length === 0) {
      await input.notifier.notify({
        title: "Coder is starting",
        body: [
          "A job is claimed but the cloud agent id is not ready yet — steer in a moment.",
          "",
          ...claimed.map((job) => `• ${job.ticketId}`),
          "",
          "Ask “what's running?” for a full status.",
        ].join("\n"),
      });
      return { status: "starting", detail: claimed[0]?.ticketId };
    }

    if (open.length === 0) {
      return handleBriefFollowUp({
        text,
        jobs,
        memory: input.memory,
        notifier: input.notifier,
        coder: input.coder,
        modelId: input.modelId,
        source: input.source,
      });
    }
  }

  const judged =
    judgment ??
    (await withJudgeSpendTicket(
      open.length === 1 ? open[0]!.ticketId : undefined,
      () => input.judge.judgeHumanReply({ text, openNeedsYou: open }),
    ));
  const ticketId =
    judged.ticketId ||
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
    via: input.judgmentOverride ? "button" : "nl",
  });

  if (open.length === 0) {
    return handleBriefFollowUp({
      text,
      jobs,
      memory: input.memory,
      notifier: input.notifier,
      coder: input.coder,
      modelId: input.modelId,
      source: input.source,
    });
  }
  if (judged.action === "ignore") {
    return { status: "ignored", detail: judged.reason };
  }

  if (!ticketId) {
    await input.notifier.notify({
      title: "Which ticket is this about?",
      body: [
        "You have more than one open question. Reply again and mention the ticket id.",
        "",
        ...open.map((item) => `• ${item.ticketId}: ${decisionOnly(item.detail).slice(0, 120)}`),
      ].join("\n"),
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
    await input.notifier.notify({
      title: "Got it — stopped",
      body: `${ticketId}\n${judged.note || text}`.slice(0, 500),
    });
    return { status: "dismissed", detail: ticketId };
  }

  if (
    judged.action === "still_needs_you" ||
    judged.action === "human_question"
  ) {
    const priorDetail = prior?.detail ?? text.slice(0, 240);
    const managerText =
      judged.action === "human_question"
        ? composeHumanQuestionReply({ humanText: text, detail: priorDetail })
        : composeStillNeedsYouReply(priorDetail);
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

    const ping = buildNeedsYouNotify({
      ticketId,
      ask: decisionOnly(nextDetail),
      taskPreview: taskTextForTicket(jobs, ticketId, decisionOnly(nextDetail)),
      ...(job?.summary ? { summary: job.summary } : {}),
      ...(job?.blurb ? { context: job.blurb } : {}),
      ...(job?.repoUrl || prior?.repoUrl
        ? { repoUrl: job?.repoUrl || prior?.repoUrl }
        : {}),
      agentUrl: job?.agentUrl,
      prUrl: job?.status === "pr_opened" ? job.detail : undefined,
    });
    await input.notifier.notify({
      title:
        judged.action === "human_question"
          ? "Here’s what I know"
          : ping.title,
      body:
        judged.action === "human_question"
          ? [ticketId, "", managerText].join("\n")
          : ping.body,
      ...(judged.action === "human_question" ? {} : { bodyIsHtml: true as const }),
      ticketId,
      choices: needsYouChoices(decisionOnly(nextDetail)),
    });
    return { status: judged.action, detail: ticketId };
  }

  const agentId = job?.agentId || prior?.agentId;
  const repoUrl =
    repoForTicket(jobs, ticketId) ||
    prior?.repoUrl ||
    job?.repoUrl;

  if (agentId && input.coder) {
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
      await input.notifier.notify({
        title: "Steered the coder",
        body: `${ticketId}\n${steered.delivery}: using your answer.`,
      });
      return { status: "steered", detail: ticketId };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (job?.branch && repoUrl) {
        const prUrl = isGitHubPrUrl(job.detail) ? job.detail.trim() : undefined;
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
        await input.notifier.notify({
          title: "Followed up with the coder",
          body: `${ticketId}\nSteer unavailable (${message.slice(0, 80)}); sent a follow-up run instead.`,
        });
        return { status: "followed_up", detail: ticketId };
      }
      log.warn("human-reply", "Steer failed; falling back to resume queue", {
        ticket: ticketId,
        error: message,
      });
    }
  }

  if (!repoUrl) {
    await input.notifier.notify({
      title: "Can't resume — missing repo",
      body: `${ticketId} has no coding repo on file. Set the profile repo or reopen the ticket.`,
    });
    return { status: "missing_repo", detail: ticketId };
  }

  const baseTask = taskTextForTicket(
    jobs,
    ticketId,
    decisionOnly(prior?.detail ?? text),
  );
  const priorDetail = prior?.detail ?? "";
  const priorWasGrill = /##\s*Grill\b/i.test(priorDetail);
  const humanAnswer = judged.note?.trim() || text;
  const conversation = [priorDetail, "", "## Human answer", humanAnswer].join(
    "\n",
  );

  const priorWasWayfinder = /##\s*Wayfinder\b/i.test(priorDetail);

  const gateResult = await tryGrillOrWayfinderContinue({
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

  const codingText = [
    baseTask,
    priorDetail.includes("## Thread")
      ? `\n${priorDetail.slice(priorDetail.indexOf("## Thread"))}`
      : "",
    "",
    "## Human answer",
    humanAnswer,
    priorWasGrill ? grillSettledMarker() : "",
    priorWasWayfinder ? wayfinderSettledMarker() : "",
  ]
    .filter(Boolean)
    .join("\n");

  await input.memory.saveJob({
    eventId: `${eventId}-clear`,
    status: "abandoned",
    detail: `human replied — resuming (${judged.reason})`,
    createdAt: new Date().toISOString(),
    ticketId,
    repoUrl,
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

  await input.notifier.notify({
    title: "Thanks — coding again",
    body: `${ticketId}\nUsing your reply to continue.`,
  });

  return { status: "resumed", detail: ticketId };
}
