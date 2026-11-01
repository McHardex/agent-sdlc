/**
 * Shared handler for natural-language human replies (Telegram, Slack, …).
 * Transport delivers text → Jev judges → manager acts (resume / steer / clarify).
 */
import { inngest } from "./client.ts";
import type { CoderPort, JobRecord, MemoryPort, NotifierPort } from "./ports.ts";
import type { HumanReplyJudgment, JevPort, OpenNeedsYou } from "./jev.ts";
import { latestByTicketId } from "./jobState.ts";
import {
  appendThreadTurn,
  composeHumanQuestionReply,
  composeStillNeedsYouReply,
  decisionOnly,
} from "./humanReplyCompose.ts";
import { needsYouChoices } from "./needsYouChoices.ts";
import { buildNeedsYouNotify } from "./needsYouNotify.ts";
import { grillSettledMarker } from "./ticketGrill.ts";
import { log } from "./log.ts";

export type ProcessHumanReplyInput = {
  text: string;
  source: "telegram" | "slack" | "webhook" | "test";
  memory: MemoryPort;
  jev: JevPort;
  notifier: NotifierPort;
  /** Required for mid-run steer / followUp on an existing Cloud Agent. */
  coder?: CoderPort;
  modelId?: string;
  send?: (events: Parameters<typeof inngest.send>[0]) => Promise<unknown>;
  /** Button taps skip Jev — choice is already structured. */
  judgmentOverride?: HumanReplyJudgment;
};

function openNeedsYouJobs(jobs: JobRecord[]): OpenNeedsYou[] {
  return [...latestByTicketId(jobs).values()]
    .filter((job) => job.status === "needs_you" && job.ticketId)
    .map((job) => ({
      ticketId: job.ticketId!,
      detail: job.detail,
      ...(job.repoUrl ? { repoUrl: job.repoUrl } : {}),
      ...(job.agentId ? { agentId: job.agentId } : {}),
      ...(job.agentUrl ? { agentUrl: job.agentUrl } : {}),
    }));
}

function runningJobs(jobs: JobRecord[]): JobRecord[] {
  return [...latestByTicketId(jobs).values()].filter(
    (job) => job.status === "running" && job.ticketId && job.agentId,
  );
}

/** Prefer fuller task text from an earlier running/queued row on the same ticket. */
function taskTextForTicket(jobs: JobRecord[], ticketId: string, fallback: string) {
  const rows = jobs
    .filter((job) => job.ticketId === ticketId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    if (
      (row.status === "running" || row.status === "queued") &&
      row.detail.trim()
    ) {
      return row.detail;
    }
  }
  return fallback;
}

function repoForTicket(jobs: JobRecord[], ticketId: string): string | undefined {
  const rows = jobs
    .filter((job) => job.ticketId === ticketId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i]!.repoUrl) return rows[i]!.repoUrl;
  }
  return undefined;
}

function latestJob(
  jobs: JobRecord[],
  ticketId: string,
): JobRecord | undefined {
  return latestByTicketId(jobs).get(ticketId);
}

export async function processHumanReply(
  input: ProcessHumanReplyInput,
): Promise<{ status: string; detail?: string }> {
  const text = input.text.trim();
  if (!text) {
    return { status: "ignored_empty" };
  }

  const jobs = await input.memory.listJobs();
  const open = openNeedsYouJobs(jobs);
  const running = runningJobs(jobs);

  log.info("human-reply", "Got a natural-language reply", {
    source: input.source,
    openNeedsYou: open.length,
    running: running.length,
    preview: text.slice(0, 120),
  });

  // Mid-run steer: nothing waiting on a decision, but a coder is live.
  if (open.length === 0 && running.length > 0) {
    return steerRunning({
      text,
      running,
      jobs,
      memory: input.memory,
      notifier: input.notifier,
      coder: input.coder,
      source: input.source,
    });
  }

  const judgment =
    input.judgmentOverride ??
    (await input.jev.judgeHumanReply({ text, openNeedsYou: open }));
  const ticketId =
    judgment.ticketId ||
    (open.length === 1 ? open[0]!.ticketId : undefined);

  log.info("human-reply", "Jev judged the reply", {
    action: judgment.action,
    ticket: ticketId ?? null,
    reason: judgment.reason,
    via: input.judgmentOverride ? "button" : "nl",
  });

  if (open.length === 0) {
    return { status: "ignored", detail: judgment.reason };
  }
  if (judgment.action === "ignore") {
    return { status: "ignored", detail: judgment.reason };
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

  if (judgment.action === "dismiss") {
    await input.memory.saveJob({
      eventId,
      status: "ignored_noise",
      detail: `human dismissed: ${text.slice(0, 200)}`,
      createdAt: new Date().toISOString(),
      ticketId,
    });
    await input.notifier.notify({
      title: "Got it — stopped",
      body: `${ticketId}\n${judgment.note || text}`.slice(0, 500),
    });
    return { status: "dismissed", detail: ticketId };
  }

  if (
    judgment.action === "still_needs_you" ||
    judgment.action === "human_question"
  ) {
    const priorDetail = prior?.detail ?? text.slice(0, 240);
    const managerText =
      judgment.action === "human_question"
        ? composeHumanQuestionReply({ humanText: text, detail: priorDetail })
        : composeStillNeedsYouReply(priorDetail);
    const nextDetail =
      judgment.action === "human_question"
        ? appendThreadTurn(priorDetail, text, managerText)
        : priorDetail;

    await input.memory.saveJob({
      eventId,
      status: "needs_you",
      detail: nextDetail,
      createdAt: new Date().toISOString(),
      ticketId,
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
      agentUrl: job?.agentUrl,
      prUrl: job?.status === "pr_opened" ? job.detail : undefined,
    });
    await input.notifier.notify({
      title:
        judgment.action === "human_question"
          ? "Here’s what I know"
          : ping.title,
      body:
        judgment.action === "human_question"
          ? [ticketId, "", managerText].join("\n")
          : ping.body,
      ticketId,
      choices: needsYouChoices(decisionOnly(nextDetail)),
    });
    return { status: judgment.action, detail: ticketId };
  }

  // resume_coding
  const agentId = job?.agentId || prior?.agentId;
  const repoUrl =
    repoForTicket(jobs, ticketId) ||
    prior?.repoUrl ||
    job?.repoUrl;

  if (agentId && input.coder) {
    const answer = judgment.note?.trim() || text;
    const steerText = [
      "Human decision for the open question:",
      decisionOnly(prior?.detail ?? ""),
      "",
      answer,
      "",
      "Continue the work with this guidance. Do not invent further product preferences.",
    ].join("\n");

    try {
      // Prefer steer into the same conversation; fall back to followUp if idle/unavailable.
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
        await input.coder.followUp({
          repoUrl,
          branch: job.branch,
          comment: steerText,
          agentId,
          ...(job.detail.startsWith("http") ? { prUrl: job.detail } : {}),
          ...(input.modelId ? { modelId: input.modelId } : {}),
        });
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
  const priorWasGrill = Boolean(prior?.detail?.includes("## Grill"));
  const codingText = [
    baseTask,
    prior?.detail && prior.detail.includes("## Thread")
      ? `\n${prior.detail.slice(prior.detail.indexOf("## Thread"))}`
      : "",
    "",
    "## Human answer",
    judgment.note?.trim() || text,
    priorWasGrill ? grillSettledMarker() : "",
  ]
    .filter(Boolean)
    .join("\n");

  await input.memory.saveJob({
    eventId: `${eventId}-clear`,
    status: "abandoned",
    detail: `human replied — resuming (${judgment.reason})`,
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

async function steerRunning(input: {
  text: string;
  running: JobRecord[];
  jobs: JobRecord[];
  memory: MemoryPort;
  notifier: NotifierPort;
  coder?: CoderPort;
  source: string;
}): Promise<{ status: string; detail?: string }> {
  if (!input.coder) {
    return { status: "missing_coder" };
  }

  let target = input.running[0]!;
  if (input.running.length > 1) {
    const mentioned = input.running.find((job) =>
      input.text.toLowerCase().includes((job.ticketId ?? "").toLowerCase()),
    );
    if (!mentioned) {
      await input.notifier.notify({
        title: "Which running job?",
        body: [
          "More than one coder is running. Mention the ticket id in your reply.",
          "",
          ...input.running.map(
            (job) =>
              `• ${job.ticketId}: ${decisionOnly(job.detail).slice(0, 100)}`,
          ),
        ].join("\n"),
      });
      return { status: "need_ticket_id" };
    }
    target = mentioned;
  }

  const agentId = target.agentId!;
  const ticketId = target.ticketId!;
  try {
    const steered = await input.coder.steer({
      agentId,
      text: input.text,
    });
    await input.memory.saveJob({
      eventId: `${input.source}-steer-${ticketId}-${Date.now()}`,
      status: "running",
      detail: target.detail,
      createdAt: new Date().toISOString(),
      ticketId,
      ...(target.repoUrl ? { repoUrl: target.repoUrl } : {}),
      agentId,
      ...(target.agentUrl ? { agentUrl: target.agentUrl } : {}),
      ...(target.branch ? { branch: target.branch } : {}),
      ...(target.activeRunId ? { activeRunId: target.activeRunId } : {}),
    });
    await input.notifier.notify({
      title: "Steered the coder",
      body: `${ticketId}\n${steered.delivery}.`,
    });
    return { status: "steered", detail: ticketId };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await input.notifier.notify({
      title: "Could not steer",
      body: `${ticketId}\n${message.slice(0, 300)}`,
    });
    return { status: "steer_failed", detail: message };
  }
}
