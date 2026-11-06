import type { CloudAgentCoderPort, JobRecord, MemoryPort, NotifierPort } from "../ports.ts";
import { isStaleJob, latestByTicketId } from "../jobState.ts";
import {
  composeBriefContinueAckHtml,
  formatBriefReplyHtml,
} from "../briefFollowUpCompose.ts";
import {
  appendBriefThread,
  loadBriefThread,
} from "../briefThread.ts";
import {
  buildFactoryStatusBody,
  looksLikeStatusAsk,
} from "../factoryStatus.ts";
import {
  loadLastBrief,
  resolveBriefItem,
  type LastBriefItem,
} from "../lastBrief.ts";
import { resolveCloudAgentUrl } from "../cloudAgentUrl.ts";
import { understandBriefChat } from "../briefChatUnderstand.ts";
import { log } from "../log.ts";
import {
  isGitHubPrUrl,
  notifySimplePostPrCapExceeded,
  postPrCoderFollowUp,
} from "../postPrAutomatedCap.ts";
import {
  carryBrief,
  latestJob,
  repoForTicket,
} from "./shared.ts";

/**
 * Idle Telegram chat: Manager LLM + saved context → reply (voice notes already STT'd upstream).
 * needs_you decisions stay on the Judge path above.
 */
export async function handleBriefFollowUp(input: {
  text: string;
  jobs: JobRecord[];
  memory: MemoryPort;
  notifier: NotifierPort;
  coder?: CloudAgentCoderPort;
  modelId?: string;
  source: string;
}): Promise<{ status: string; detail?: string }> {
  if (looksLikeStatusAsk(input.text)) {
    const statusBody = await buildFactoryStatusBody(input.memory);
    await input.notifier.notify({
      title: statusBody.title,
      body: statusBody.body,
      bodyIsHtml: true,
    });
    return { status: "factory_status", detail: statusBody.title };
  }

  const brief = await loadLastBrief();
  const items = brief?.items ?? [];
  if (items.length === 0) {
    const statusBody = await buildFactoryStatusBody(input.memory);
    await input.notifier.notify({
      title: statusBody.title,
      body: [
        "Nothing is waiting on a decision right now.",
        "",
        statusBody.body,
      ].join("\n"),
      bodyIsHtml: true,
    });
    return { status: "status", detail: "no-brief" };
  }
  const thread = await loadBriefThread();
  const bound =
    (items.length ? resolveBriefItem(input.text, items) : undefined) ??
    (thread.focusTicketId
      ? items.find((i) => i.ticketId === thread.focusTicketId)
      : undefined);
  const hintTicketId = bound?.ticketId ?? thread.focusTicketId;
  const factoryLive = summarizeFactoryLive(input.jobs, hintTicketId);

  const { listStackedPrManifests } = await import("../stackedPrs.ts");
  const { summarizeStackedPrsForAsk } = await import("../stackedPrMergeGuide.ts");
  const stackFacts = summarizeStackedPrsForAsk(await listStackedPrManifests());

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

async function continueBriefPr(input: {
  text: string;
  note?: string;
  ticketId: string;
  item: LastBriefItem;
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
    live?.repoUrl || item.repoUrl || repoForTicket(input.jobs, ticketId);
  const branch = live?.branch || item.branch;
  const agentId = live?.agentId || item.agentId;
  const agentUrl = resolveCloudAgentUrl({
    agentUrl: live?.agentUrl ?? item.agentUrl,
    agentId,
  });
  const prUrl =
    (live?.status === "pr_opened" || live?.status === "pr_paused") &&
    isGitHubPrUrl(live.detail)
      ? live.detail.trim()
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
          "Human follow-up from brief chat:",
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
