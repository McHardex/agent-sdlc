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
  isGitHubPrUrl,
  notifySimplePostPrCapExceeded,
  postPrCoderFollowUp,
} from "../postPrAutomatedCap.ts";
import { buildDeskAckNotify } from "../operatorNotify.ts";
import {
  carryBrief,
  latestJob,
  repoForTicket,
  resolveCodingTaskText,
} from "./shared.ts";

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
}): Promise<{ status: string; detail?: string }> {
  const { ticketId, item } = input;
  if (!input.coder) {
    await input.notifier.notify({
      title: "Coder unavailable",
      body: `${ticketId}\nI understood you want more work, but no coder plug is configured.`,
    });
    return { status: "missing_coder", detail: ticketId };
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
  const prUrl =
    (live?.status === "pr_opened" || live?.status === "pr_paused") &&
    isGitHubPrUrl(live.detail)
      ? live.detail.trim()
      : item?.prUrl;
  const instruction = (input.note?.trim() || input.text).slice(0, 800);

  if (live?.status === "running" && agentId && !isStaleJob(live)) {
    const steerText = [
      "Human steering note (manager desk):",
      instruction,
      "",
      "Apply this guidance on the current task. Do not invent further product preferences.",
    ].join("\n");
    try {
      const steered = await input.coder.steer({ agentId, text: steerText });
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
      const ackPlain =
        input.ackBody?.trim() ||
        `${steered.delivery}: sent your coding instruction to the live coder.`;
      await appendBriefThread({
        focusTicketId: ticketId,
        clearPendingPick: true,
        human: input.text,
        assistant: ackPlain,
      });
      const ping = buildDeskAckNotify({
        kind: "Steered",
        ticketId,
        lead: ackPlain,
        ...(agentUrl ? { agentUrl } : {}),
        ...(prUrl ? { prUrl } : {}),
        next: "I'll ping when there is a PR update or another question.",
      });
      await input.notifier.notify({
        title: ping.title,
        body: ping.body,
        bodyIsHtml: true,
        ticketId,
      });
      return { status: "steered", detail: ticketId };
    } catch (error) {
      log.warn("human-reply", "Desk steer failed — trying follow-up", {
        ticket: ticketId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (!repoUrl || !branch) {
    const waitingYou = live?.status === "needs_you";
    const ping = buildDeskAckNotify({
      kind: "Can't continue yet",
      ticketId,
      lead: waitingYou
        ? "This ticket is still waiting on you (Grill / Decision) — coding has not started, so there is nothing to steer yet."
        : "No branch on file yet — coding has not started, so there is nothing to steer.",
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
    return { status: "brief_continue_missing_context", detail: ticketId };
  }

  try {
    const followResult = await postPrCoderFollowUp({
      memory: input.memory,
      coder: input.coder,
      source: input.source,
      eventTag: `brief-${ticketId}`,
      ticketId,
      followUp: {
        repoUrl,
        branch,
        comment: [
          "Human follow-up from manager desk:",
          instruction,
          "",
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
      return notifySimplePostPrCapExceeded({
        notifier: input.notifier,
        ticketId,
        used: followResult.used,
        cap: followResult.cap,
      });
    }

    if (prUrl) {
      await input.memory.saveJob({
        eventId: `${input.source}-brief-continue-${ticketId}-${Date.now()}`,
        status: "pr_opened",
        detail: prUrl,
        createdAt: new Date().toISOString(),
        ticketId,
        ...carryBrief(live),
        repoUrl,
        branch,
        ...(agentId ? { agentId } : {}),
        ...(agentUrl ? { agentUrl } : {}),
      });
    }

    await appendBriefThread({
      focusTicketId: ticketId,
      clearPendingPick: true,
      human: input.text,
      assistant: `Continuing on ${ticketId}: ${instruction}`,
    });

    const ping = buildDeskAckNotify({
      kind: "Continuing",
      ticketId,
      lead: input.ackBody?.trim() || instruction.slice(0, 280),
      ...(agentUrl ? { agentUrl } : {}),
      ...(prUrl ? { prUrl } : {}),
      next: "I'll ping when the follow-up finishes or needs you again.",
    });
    await input.notifier.notify({
      title: ping.title,
      body: ping.body,
      bodyIsHtml: true,
      ticketId,
    });
    return { status: "brief_continued", detail: ticketId };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const ping = buildDeskAckNotify({
      kind: "Continue failed",
      ticketId,
      lead: message.slice(0, 280),
      next: "Say retry, or open the PR/agent link and continue there.",
    });
    await input.notifier.notify({
      title: ping.title,
      body: ping.body,
      bodyIsHtml: true,
      ticketId,
    });
    return { status: "brief_continue_failed", detail: message };
  }
}
