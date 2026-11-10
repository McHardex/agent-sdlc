/**
 * Manager desk coding mutate path — steer live agent or post-PR followUp.
 * Never used for Q&A (that is ticketInquiry).
 */
import { appendBriefThread } from "../briefThread.ts";
import { resolveCloudAgentUrl } from "../cloudAgentUrl.ts";
import { isStaleJob } from "../jobState.ts";
import type { LastBriefItem } from "../lastBrief.ts";
import { log } from "../log.ts";
import type { CloudAgentCoderPort, JobRecord, MemoryPort, NotifierPort } from "../ports.ts";
import {
  formatPostPrCapExceededReason,
  isPostPrOverride,
  notifySimplePostPrCapExceeded,
  postPrCoderFollowUp,
} from "../postPrAutomatedCap.ts";
import { buildDeskAckNotify } from "../operatorNotify.ts";
import {
  carryBrief,
  latestJob,
  prUrlOnTicket,
  repoForTicket,
  resolveCodingTaskText,
} from "./shared.ts";

/** One sentence the operator should read after a steer. Names the result, not their words. */
export function coderResultLine(input: {
  prUrl?: string;
  question?: string;
  sentLive?: boolean;
  blocked?: string;
}): string {
  const blocked = input.blocked?.trim();
  if (blocked) return blocked;
  const question = input.question?.trim();
  if (question) return `${question}\n\nReply with what to do.`;
  if (input.sentLive) {
    return "Sent that to the coder on the live run. I'll message you when it updates the pull request.";
  }
  const prUrl = input.prUrl?.trim();
  if (prUrl) {
    const n = prUrl.match(/\/pull\/(\d+)/)?.[1];
    const name = n ? `PR #${n}` : "the pull request";
    return `Done. The coder finished and updated ${name}.\n${prUrl}`;
  }
  return "The coder finished. No pull request link came back.";
}

async function saveFollowUpRunning(input: {
  memory: MemoryPort;
  source: string;
  ticketId: string;
  jobs: JobRecord[];
  live?: JobRecord;
  instruction: string;
  repoUrl: string;
  branch: string;
  agentId?: string;
  agentUrl?: string;
}): Promise<void> {
  const codingDetail =
    (await resolveCodingTaskText({
      jobs: input.jobs,
      ticketId: input.ticketId,
      fallback: input.live?.detail || input.instruction,
    })) || input.instruction.slice(0, 240);
  await input.memory.saveJob({
    eventId: `${input.source}-follow-up-running-${input.ticketId}-${Date.now()}`,
    status: "running",
    detail: `Follow-up: ${codingDetail.slice(0, 200)}`,
    createdAt: new Date().toISOString(),
    ticketId: input.ticketId,
    ...carryBrief(input.live),
    repoUrl: input.repoUrl,
    branch: input.branch,
    ...(input.agentId ? { agentId: input.agentId } : {}),
    ...(input.agentUrl ? { agentUrl: input.agentUrl } : {}),
  });
}

async function saveFollowUpBlocked(input: {
  memory: MemoryPort;
  source: string;
  ticketId: string;
  live?: JobRecord;
  detail: string;
  repoUrl: string;
  branch: string;
  agentId?: string;
  agentUrl?: string;
  eventTag: string;
}): Promise<void> {
  await input.memory.saveJob({
    eventId: `${input.source}-follow-up-blocked-${input.eventTag}-${input.ticketId}-${Date.now()}`,
    status: "needs_you",
    detail: input.detail.trim().slice(0, 500),
    createdAt: new Date().toISOString(),
    ticketId: input.ticketId,
    ...carryBrief(input.live),
    repoUrl: input.repoUrl,
    branch: input.branch,
    ...(input.agentId ? { agentId: input.agentId } : {}),
    ...(input.agentUrl ? { agentUrl: input.agentUrl } : {}),
  });
}

export async function continueBriefPr(input: {
  text: string;
  note?: string;
  ticketId: string;
  item?: LastBriefItem;
  jobs: JobRecord[];
  memory: MemoryPort;
  notifier: NotifierPort;
  coder?: CloudAgentCoderPort;
  modelId?: string;
  source: string;
  ackBody?: string;
}): Promise<{ status: string; detail?: string; chat?: string }> {
  const { ticketId, item } = input;
  if (!input.coder) {
    const chat = "No coder is configured, so I could not send that.";
    await input.notifier.notify({
      title: "Coder unavailable",
      body: `${ticketId}\n${chat}`,
    });
    return { status: "missing_coder", detail: ticketId, chat };
  }

  const live = latestJob(input.jobs, ticketId);
  const repoUrl =
    live?.repoUrl || item?.repoUrl || repoForTicket(input.jobs, ticketId);
  const branch = live?.branch || item?.branch;
  const agentId = live?.agentId || item?.agentId;
  const rawAgentUrl = live?.agentUrl ?? item?.agentUrl;
  const agentUrl = resolveCloudAgentUrl({
    ...(rawAgentUrl ? { agentUrl: rawAgentUrl } : {}),
    ...(agentId ? { agentId } : {}),
  });
  const prUrl = prUrlOnTicket(input.jobs, ticketId) ?? item?.prUrl;
  const instruction = (input.note?.trim() || input.text).slice(0, 800);

  if (live?.status === "running" && agentId && !isStaleJob(live)) {
    const steerText = [
      "Human steering note (manager desk):",
      instruction,
      "",
      "Apply this guidance on the current task. Do not invent further product preferences.",
    ].join("\n");
    try {
      await input.coder.steer({ agentId, text: steerText });
      const codingDetail =
        (await resolveCodingTaskText({
          jobs: input.jobs,
          ticketId,
          fallback: live.detail,
        })) || live.detail;
      await input.memory.saveJob({
        eventId: `${input.source}-desk-steer-${ticketId}-${Date.now()}`,
        status: "running",
        detail: codingDetail,
        createdAt: new Date().toISOString(),
        ticketId,
        ...carryBrief(live),
        ...(repoUrl ? { repoUrl } : {}),
        agentId,
        ...(agentUrl ? { agentUrl } : {}),
        ...(branch ? { branch } : {}),
      });
      const chat = coderResultLine({ sentLive: true });
      await appendBriefThread({
        focusTicketId: ticketId,
        clearPendingPick: true,
        human: input.text,
        assistant: chat,
      });
      const ping = buildDeskAckNotify({
        kind: "Steered",
        ticketId,
        lead: chat,
        ...(agentUrl ? { agentUrl } : {}),
        ...(prUrl ? { prUrl } : {}),
      });
      await input.notifier.notify({
        title: ping.title,
        body: ping.body,
        bodyIsHtml: true,
        ticketId,
      });
      return { status: "steered", detail: ticketId, chat };
    } catch (error) {
      log.warn("human-reply", "Desk steer failed — trying follow-up", {
        ticket: ticketId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (!repoUrl || !branch) {
    const waitingYou = live?.status === "needs_you";
    const chat = waitingYou
      ? "Coding has not started. This ticket is still waiting on a Grill or Decision answer."
      : "Coding has not started, so there is no branch to send that to.";
    const ping = buildDeskAckNotify({
      kind: "Can't continue yet",
      ticketId,
      lead: chat,
      ...(prUrl ? { prUrl } : {}),
      next: waitingYou
        ? "Answer the open Grill/Decision ping first (or tap the buttons on that message)."
        : prUrl
          ? "Comment on the PR, or Retry so coding gets a branch, then ask again."
          : "Tap Retry / pick up so coding starts, then send the instruction.",
    });
    await input.notifier.notify({
      title: ping.title,
      body: ping.body,
      bodyIsHtml: true,
      ticketId,
    });
    return { status: "brief_continue_missing_context", detail: ticketId, chat };
  }

  try {
    await saveFollowUpRunning({
      memory: input.memory,
      source: input.source,
      ticketId,
      jobs: input.jobs,
      live,
      instruction,
      repoUrl,
      branch,
      ...(agentId ? { agentId } : {}),
      ...(agentUrl ? { agentUrl } : {}),
    });
    const waiveCap = isPostPrOverride(
      `${input.text}\n${input.note ?? ""}`,
    );
    const followResult = await postPrCoderFollowUp({
      memory: input.memory,
      coder: input.coder,
      source: input.source,
      eventTag: `brief-${ticketId}`,
      ticketId,
      ...(waiveCap ? { waiveCap: true } : {}),
      followUp: {
        repoUrl,
        branch,
        comment: [
          "Human follow-up from manager desk:",
          instruction,
          "",
          "Stay inside this ticket. Do not commit unrelated refactors, new features, or other tickets.",
          "If this note is not about this ticket, change nothing.",
          prUrl
            ? "Continue on this PR. Do not open a second PR."
            : "Continue on this branch. Open a PR when the work is ready.",
        ].join("\n"),
        ...(agentId ? { agentId } : {}),
        ...(prUrl ? { prUrl } : {}),
        ...(input.modelId ? { modelId: input.modelId } : {}),
      },
    });
    if (!followResult.ok) {
      await saveFollowUpBlocked({
        memory: input.memory,
        source: input.source,
        ticketId,
        live,
        detail: formatPostPrCapExceededReason(
          followResult.used,
          followResult.cap,
        ),
        repoUrl,
        branch,
        eventTag: "post-pr-cap",
        ...(agentId ? { agentId } : {}),
        ...(agentUrl ? { agentUrl } : {}),
      });
      const capped = await notifySimplePostPrCapExceeded({
        notifier: input.notifier,
        ticketId,
        used: followResult.used,
        cap: followResult.cap,
      });
      return {
        ...capped,
        chat: `Stopped. This pull request already used ${followResult.used} of ${followResult.cap} automated fixes. Tell me to lift the post-PR limit, or to clean up this pull request.`,
      };
    }

    const openedPr = followResult.prUrl || prUrl;
    const stillAsking = followResult.needsHuman?.question?.trim();
    await input.memory.saveJob({
      eventId: `${input.source}-brief-continue-${ticketId}-${Date.now()}`,
      status: stillAsking || !openedPr ? "needs_you" : "pr_opened",
      detail: stillAsking || openedPr || instruction,
      createdAt: new Date().toISOString(),
      ticketId,
      ...carryBrief(live),
      repoUrl,
      branch,
      ...(agentId ? { agentId } : {}),
      ...(agentUrl ? { agentUrl } : {}),
    });

    await appendBriefThread({
      focusTicketId: ticketId,
      clearPendingPick: true,
      human: input.text,
      assistant: `Continuing on ${ticketId}: ${instruction}`,
    });

    const chat = coderResultLine({
      ...(stillAsking ? { question: stillAsking } : {}),
      ...(openedPr ? { prUrl: openedPr } : {}),
    });
    const ping = buildDeskAckNotify({
      kind: stillAsking ? "Question" : "Done",
      ticketId,
      lead: chat.split("\n")[0] || chat,
      ...(agentUrl ? { agentUrl } : {}),
      ...(openedPr ? { prUrl: openedPr } : {}),
      ...(stillAsking ? { next: "Reply with what to do." } : {}),
    });
    await input.notifier.notify({
      title: ping.title,
      body: ping.body,
      bodyIsHtml: true,
      ticketId,
    });
    return { status: "brief_continued", detail: ticketId, chat };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (repoUrl && branch) {
      await saveFollowUpBlocked({
        memory: input.memory,
        source: input.source,
        ticketId,
        live,
        detail: `Could not continue: ${message.slice(0, 240)}`,
        repoUrl,
        branch,
        eventTag: "error",
        ...(agentId ? { agentId } : {}),
        ...(agentUrl ? { agentUrl } : {}),
      }).catch(() => undefined);
    }
    const chat = coderResultLine({
      blocked: `Could not continue: ${message.slice(0, 240)}`,
    });
    const ping = buildDeskAckNotify({
      kind: "Continue failed",
      ticketId,
      lead: chat,
      next: "Say retry, or open the PR and continue there.",
    });
    await input.notifier.notify({
      title: ping.title,
      body: ping.body,
      bodyIsHtml: true,
      ticketId,
    });
    return { status: "brief_continue_failed", detail: message, chat };
  }
}
