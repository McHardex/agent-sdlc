/**
 * Shared handler for natural-language human replies (Telegram, Slack, …).
 * Transport delivers text → Jev judges → manager acts (resume / steer / clarify).
 */
import { inngest } from "./client.ts";
import type { CoderPort, JobRecord, MemoryPort, NotifierPort } from "./ports.ts";
import type { HumanReplyJudgment, JevPort, OpenNeedsYou } from "./jev.ts";
import { isStaleJob, latestByTicketId } from "./jobState.ts";
import {
  appendThreadTurn,
  composeHumanQuestionReply,
  composeStillNeedsYouReply,
  decisionOnly,
} from "./humanReplyCompose.ts";
import { needsYouChoices } from "./needsYouChoices.ts";
import { buildNeedsYouNotify } from "./needsYouNotify.ts";
import { grillSettledMarker } from "./ticketGrill.ts";
import {
  buildFactoryStatusBody,
  looksLikeSimpleGreeting,
} from "./factoryStatus.ts";
import { understandBriefChat } from "./briefChatUnderstand.ts";
import {
  composeBriefContinueAckHtml,
  formatBriefReplyHtml,
} from "./briefFollowUpCompose.ts";
import {
  appendBriefThread,
  loadBriefThread,
} from "./briefThread.ts";
import {
  loadLastBrief,
  resolveBriefItem,
  type LastBriefItem,
} from "./lastBrief.ts";
import { resolveCloudAgentUrl } from "./cloudAgentUrl.ts";
import { withJevSpendTicket } from "./jevSpendContext.ts";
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

/** Running jobs that can receive a Cloud Agents steer. */
function steerableJobs(jobs: JobRecord[]): JobRecord[] {
  return [...latestByTicketId(jobs).values()].filter(
    (job) => job.status === "running" && job.ticketId && job.agentId,
  );
}

/** Any non-stale running claim (may still be waiting for agentId — F13). */
function claimedRunningJobs(jobs: JobRecord[]): JobRecord[] {
  return [...latestByTicketId(jobs).values()].filter(
    (job) => job.status === "running" && job.ticketId,
  );
}

/**
 * Prefer the fullest ticket body for resume — not the short ## Grill ask.
 * Running/queued first, then any historical row that still looks like the issue.
 */
function taskTextForTicket(jobs: JobRecord[], ticketId: string, fallback: string) {
  const rows = jobs
    .filter((job) => job.ticketId === ticketId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const looksLikeFullTicket = (detail: string) =>
    /##\s*(Goal|Scope|Acceptance)\b/i.test(detail) ||
    (/Phase\s*1/i.test(detail) && /Phase\s*2/i.test(detail)) ||
    (/stacked/i.test(detail) && detail.length > 280);

  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    if (
      (row.status === "running" || row.status === "queued") &&
      row.detail.trim() &&
      !/^##\s*Grill\b/i.test(row.detail.trim())
    ) {
      return row.detail;
    }
  }

  let best: string | undefined;
  for (const row of rows) {
    const d = row.detail?.trim();
    if (!d || /^##\s*Grill\b/i.test(d)) continue;
    if (!looksLikeFullTicket(d)) continue;
    if (!best || d.length > best.length) best = d;
  }
  if (best) return best;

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

/** Keep skim fields across resume / steer rows. */
function carryBrief(
  job?: JobRecord,
): Pick<JobRecord, "summary" | "blurb" | "priority"> {
  return {
    ...(job?.summary ? { summary: job.summary } : {}),
    ...(job?.blurb ? { blurb: job.blurb } : {}),
    ...(job?.priority ? { priority: job.priority } : {}),
  };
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

  // Button taps skip status/steer routing — honor the structured choice (F8).
  const judgment =
    input.judgmentOverride ??
    null;

  if (!judgment) {
    // Bare greetings → factory status (F6). Longer asks use Manager Ask below.
    if (looksLikeSimpleGreeting(text)) {
      const status = await buildFactoryStatusBody(input.memory);
      await input.notifier.notify(status);
      return { status: "status", detail: status.title };
    }

    // Mid-run steer: nothing waiting on a decision, but a coder is live.
    if (open.length === 0 && steerable.length > 0) {
      return steerRunning({
        text,
        running: steerable,
        jobs,
        memory: input.memory,
        notifier: input.notifier,
        coder: input.coder,
        source: input.source,
      });
    }

    // Claimed but agentId not saved yet — tell the human instead of ignoring (F13).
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

    // Idle NL → Manager Ask understands the message from live facts (no regex).
    // needs_you path below stays first when something is open.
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
    (await withJevSpendTicket(
      open.length === 1 ? open[0]!.ticketId : undefined,
      () => input.jev.judgeHumanReply({ text, openNeedsYou: open }),
    ));
  const ticketId =
    judged.ticketId ||
    (open.length === 1 ? open[0]!.ticketId : undefined);

  // Button with ticketId but needs_you row missing — still act on that ticket.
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

  log.info("human-reply", "Jev judged the reply", {
    action: judged.action,
    ticket: ticketId ?? null,
    reason: judged.reason,
    via: input.judgmentOverride ? "button" : "nl",
  });

  // Button override with no open needs_you already rebuilt `open` above when possible.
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
      ticketId,
      choices: needsYouChoices(decisionOnly(nextDetail)),
    });
    return { status: judged.action, detail: ticketId };
  }

  // resume_coding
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
  const priorWasGrill = Boolean(prior?.detail?.includes("## Grill"));
  const codingText = [
    baseTask,
    prior?.detail && prior.detail.includes("## Thread")
      ? `\n${prior.detail.slice(prior.detail.indexOf("## Thread"))}`
      : "",
    "",
    "## Human answer",
    judged.note?.trim() || text,
    priorWasGrill ? grillSettledMarker() : "",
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

/**
 * Idle Telegram chat: cheap LLM + saved context → reply.
 * needs_you decisions stay on the Jev path above.
 */
async function handleBriefFollowUp(input: {
  text: string;
  jobs: JobRecord[];
  memory: MemoryPort;
  notifier: NotifierPort;
  coder?: CoderPort;
  modelId?: string;
  source: string;
}): Promise<{ status: string; detail?: string }> {
  const brief = await loadLastBrief();
  const items = brief?.items ?? [];
  const thread = await loadBriefThread();
  const bound =
    (items.length ? resolveBriefItem(input.text, items) : undefined) ??
    (thread.focusTicketId
      ? items.find((i) => i.ticketId === thread.focusTicketId)
      : undefined);
  const hintTicketId = bound?.ticketId ?? thread.focusTicketId;
  const factoryLive = summarizeFactoryLive(input.jobs, hintTicketId);

  const { listStacks } = await import("./stack.ts");
  const { summarizeStacksForAsk } = await import("./stackMergeGuide.ts");
  const stackFacts = summarizeStacksForAsk(await listStacks());

  const understood = await understandBriefChat({
    text: input.text,
    items,
    priorTurns: thread.turns,
    factoryLive,
    stackFacts,
    ...(hintTicketId ? { hintedTicketId: hintTicketId } : {}),
  });

  const ticketId = understood.ticketId || hintTicketId;
  log.info("human-reply", "Chat turn", {
    action: understood.action,
    ticket: ticketId ?? null,
    understanding: understood.understanding.slice(0, 160),
  });

  const reply = understood.reply.trim();
  await appendBriefThread({
    ...(ticketId ? { focusTicketId: ticketId } : {}),
    human: input.text,
    assistant: reply,
  });

  if (understood.action === "continue_pr" && ticketId) {
    const item: LastBriefItem | undefined =
      items.find((i) => i.ticketId === ticketId) ?? bound;
    if (item) {
      return continueBriefPr({
        text: input.text,
        note: understood.coderInstruction ?? input.text,
        ticketId,
        item,
        jobs: input.jobs,
        memory: input.memory,
        notifier: input.notifier,
        coder: input.coder,
        modelId: input.modelId,
        source: input.source,
        ackBody: reply,
      });
    }
  }

  await input.notifier.notify({
    title: ticketId ? `Re · ${ticketId}` : "Factory",
    body: formatBriefReplyHtml(reply),
    bodyIsHtml: true,
    ...(ticketId ? { ticketId } : {}),
  });
  return {
    status:
      understood.action === "ignore"
        ? "chat_ignore"
        : ticketId
          ? "chat_reply"
          : "chat_reply",
    detail: ticketId ?? understood.understanding.slice(0, 80),
  };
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
    `Queued (waiting for a free coder slot): ${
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
        (focus.detail?.startsWith("http") ? ` detail=${focus.detail}` : ""),
    );
  }
  return lines.join("\n");
}

async function continueBriefPr(input: {
  text: string;
  note?: string;
  ticketId: string;
  item: LastBriefItem;
  jobs: JobRecord[];
  memory: MemoryPort;
  notifier: NotifierPort;
  coder?: CoderPort;
  modelId?: string;
  source: string;
  /** LLM chat reply to show alongside the continue ack. */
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
    live?.repoUrl || item.repoUrl || repoForTicket(input.jobs, ticketId);
  const branch = live?.branch || item.branch;
  const agentId = live?.agentId || item.agentId;
  const agentUrl = resolveCloudAgentUrl({
    agentUrl: live?.agentUrl ?? item.agentUrl,
    agentId,
  });
  const prUrl =
    (live?.status === "pr_opened" || live?.status === "pr_paused") &&
    live.detail.startsWith("http")
      ? live.detail
      : item.prUrl;
  const instruction = (input.note?.trim() || input.text).slice(0, 800);

  if (!repoUrl || !branch) {
    await input.notifier.notify({
      title: "Need PR context",
      body: [
        `I want to continue ${ticketId}, but I’m missing the branch/repo from memory.`,
        prUrl
          ? `Open the PR and comment there, or reply after the next sync:\n${prUrl}`
          : "Open the PR on GitHub and leave a review comment.",
      ].join("\n"),
    });
    return { status: "brief_continue_missing_context", detail: ticketId };
  }

  try {
    await input.coder.followUp({
      repoUrl,
      branch,
      comment: [
        "Human follow-up from brief chat:",
        instruction,
        "",
        "Continue on this PR branch. Do not open a second PR.",
      ].join("\n"),
      ...(agentId ? { agentId } : {}),
      ...(prUrl ? { prUrl } : {}),
      ...(input.modelId ? { modelId: input.modelId } : {}),
    });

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
      human: input.text,
      assistant: `Continuing on ${ticketId}: ${instruction}`,
    });

    const ack =
      input.ackBody?.trim() ||
      composeBriefContinueAckHtml({
        ticketId,
        instruction,
        ...(prUrl ? { prUrl } : {}),
        ...(agentUrl ? { agentUrl } : {}),
      });
    await input.notifier.notify({
      title: "Continuing on the PR",
      body: input.ackBody?.trim()
        ? formatBriefReplyHtml(ack)
        : ack,
      bodyIsHtml: true,
    });
    return { status: "brief_continued", detail: ticketId };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await input.notifier.notify({
      title: "Could not continue",
      body: `${ticketId}\n${message.slice(0, 300)}`,
    });
    return { status: "brief_continue_failed", detail: message };
  }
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
      ...carryBrief(target),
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
