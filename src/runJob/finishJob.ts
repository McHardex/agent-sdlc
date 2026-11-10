import { routeAttention } from "../attentionRouter.ts";
import {
  commentOnGithubIssue,
  githubIssueNumber,
} from "../githubIssueComment.ts";
import { completeTaskSummary, shortSummary } from "../humanBrief.ts";
import {
  buildBudgetPausedNotify,
  buildNeedsYouNotify,
  buildPrReadyNotify,
} from "../operatorNotify.ts";
import { jobStatusPlainLabel } from "./jobStatusLabel.ts";
import { log } from "../log.ts";
import { latestByTicketId } from "../jobState.ts";
import type {
  MemoryPort,
  NotifyChoice,
  NotifierPort,
} from "../ports.ts";
import type { JudgePort, OutcomeKind } from "../judge.ts";
import { setRunState } from "../workspace.ts";
import type { RunJobInput } from "./types.ts";

export type JobFinishExtras = {
  branch?: string;
  agentId?: string;
  agentUrl?: string;
  activeRunId?: string;
  modelId?: string;
  stackedPrId?: string;
  stackedPrLayer?: number;
};

export type JobFinishResult = { status: string; detail: string };

export type JobFinishHelpers = {
  maybeNotify: (args: {
    outcome: OutcomeKind;
    title: string;
    body: string;
    bodyIsHtml?: boolean;
    choices?: NotifyChoice[];
    notifyTicketId?: string;
  }) => Promise<void>;
  finish: (
    status: string,
    detail: string,
    extras?: JobFinishExtras,
  ) => Promise<JobFinishResult>;
  setNotifyPriority: (priority: "P0" | "P1" | "P2" | undefined) => void;
};

export function createJobFinishHelpers(input: {
  runJobInput: RunJobInput;
  who: string;
  text: string;
  judge: JudgePort;
  memory: MemoryPort;
  notifier: NotifierPort;
  repoUrl: string;
  ticketId?: string;
  eventId: string;
}): JobFinishHelpers {
  const { runJobInput, who, text, judge, memory, notifier, repoUrl, ticketId, eventId } =
    input;

  const ticketSummary = shortSummary(text);
  const ticketBlurb = completeTaskSummary(text);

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
      judge,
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
    extras?: JobFinishExtras,
  ): Promise<JobFinishResult> => {
    const plain = jobStatusPlainLabel(status, detail);
    log.info("job", plain, {
      ticket: who,
      status,
      detail: detail.slice(0, 160),
      ...(extras?.branch ? { branch: extras.branch } : {}),
    });

    const queueKind =
      status === "queued"
        ? runJobInput.skipDeliveryShape || runJobInput.stackedPrLayer != null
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
            ...(extras?.stackedPrId ? { stackedPrId: extras.stackedPrId } : {}),
            ...(extras?.stackedPrLayer != null
              ? { stackedPrLayer: extras.stackedPrLayer }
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
            ...(extras?.stackedPrId ? { stackedPrId: extras.stackedPrId } : {}),
            ...(extras?.stackedPrLayer != null
              ? { stackedPrLayer: extras.stackedPrLayer }
              : {}),
          }
        : {}),
    });

    if (status === "pr_opened") {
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

      const prior = ticketId
        ? latestByTicketId(await memory.listJobs()).get(ticketId)
        : undefined;
      const ping = buildPrReadyNotify({
        ...(ticketId ? { ticketId } : {}),
        prUrl: detail,
        ...(prior?.agentUrl || extras?.agentUrl
          ? { agentUrl: prior?.agentUrl || extras?.agentUrl }
          : {}),
        ...(ticketSummary ? { summary: ticketSummary } : {}),
        repoUrl,
      });
      await maybeNotify({
        outcome: "pr_opened",
        title: ping.title,
        body: ping.body,
        bodyIsHtml: true,
        ...(ticketId ? { notifyTicketId: ticketId } : {}),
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

    if (status === "paused_budget") {
      const { isDailyBudgetWaived } = await import("../budget.ts");
      if (!(await isDailyBudgetWaived())) {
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
      } else {
        log.info("job", "Daily cap waived — not pausing factory runState", {
          ticket: who,
        });
      }
      const ping = buildBudgetPausedNotify({
        ...(ticketId ? { ticketId } : {}),
        detail,
      });
      await maybeNotify({
        outcome: "paused_budget",
        title: ping.title,
        body: ping.body,
        bodyIsHtml: true,
        ...(ticketId ? { notifyTicketId: ticketId } : {}),
      });
    }

    return { status, detail };
  };

  return {
    maybeNotify,
    finish,
    setNotifyPriority: (priority) => {
      notifyPriority = priority;
    },
  };
}
