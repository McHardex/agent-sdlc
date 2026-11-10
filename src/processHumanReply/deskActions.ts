/**
 * Notifier desk run-actions: pickup, prioritize, close/comment PR, intake, unarchive.
 * Deterministic handlers — Manager only classifies; never merge.
 */
import { inngest } from "../client.ts";
import { appendBriefThread } from "../briefThread.ts";
import {
  closePullRequest,
  commentOnPullRequest,
  fetchTicketById,
  fetchPullRequest,
  findMergedPrForTicket,
  findOpenPrForTicket,
  parseGitHubPrUrl,
  resolvePrUrlFromJobDetail,
} from "../githubDeskOps.ts";
import { parseGithubTicketId } from "../githubTicketId.ts";
import { parseOwnerRepo, githubCodingRepoUrl } from "../githubTracker.ts";
import { buildDeskAckNotify } from "../operatorNotify.ts";
import {
  archiveRememberedJob,
  unarchiveRememberedJob,
} from "../jobArchive.ts";
import {
  BLOCKING_JOB_STATUSES,
  countActiveRunning,
  isStaleJob,
  latestByTicketId,
  listActiveRunning,
} from "../jobState.ts";
import { log } from "../log.ts";
import { isGitHubPrUrl } from "../postPrAutomatedCap.ts";
import type { JobRecord, MemoryPort, NotifierPort, Priority } from "../ports.ts";
import { rankRunningForSeats } from "../scheduler.ts";
import { pollAndSendTickets } from "../ticketIntake.ts";
import { looksLikeFactoryStartIntent } from "../notifierChatHeuristics.ts";
import {
  formatOrientAsk,
  produceOrientBrief,
} from "../ticketOrient.ts";
import { ticketOneLiner } from "../needsYouAsk.ts";
import { getEffectiveSettings, isAcceptingWork, setRunState } from "../workspace.ts";
import { resolveDeskTicketOrAsk } from "./deskAskWhich.ts";
import { resolveCodingTaskText, taskTextForTicket } from "./shared.ts";

export type DeskSend = (
  events: Parameters<typeof inngest.send>[0],
) => Promise<unknown>;

type DeskAck = { status: string; detail?: string };

async function ack(input: {
  notifier: NotifierPort;
  text: string;
  /** Preferred: short kind label (Pickup, Retry, Intake, …). */
  kind?: string;
  lead?: string;
  detailLines?: string[];
  next?: string;
  /** Legacy: title + plain body — still structured via buildDeskAckNotify. */
  title?: string;
  body?: string;
  ticketId?: string;
  status: string;
  detail?: string;
}): Promise<DeskAck> {
  const kind =
    input.kind?.trim() ||
    input.title?.split("·")[0]?.trim() ||
    "Desk";
  const lead =
    input.lead?.trim() ||
    input.body?.trim() ||
    input.title?.trim() ||
    "Done.";
  const ping = buildDeskAckNotify({
    kind,
    lead,
    ...(input.detailLines?.length ? { detailLines: input.detailLines } : {}),
    ...(input.next ? { next: input.next } : {}),
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
  });
  await appendBriefThread({
    ...(input.ticketId
      ? { focusTicketId: input.ticketId, clearPendingPick: true }
      : {}),
    human: input.text,
    assistant: [lead, ...(input.detailLines ?? []), input.next]
      .filter(Boolean)
      .join("\n"),
  });
  await input.notifier.notify({
    title: ping.title,
    body: ping.body,
    bodyIsHtml: true,
    ...(ping.ticketId ? { ticketId: ping.ticketId } : {}),
  });
  return { status: input.status, detail: input.detail ?? input.ticketId };
}

function ticketText(ticket: { id: string; title: string; body: string }) {
  return `${ticket.id}: ${ticket.title}\n\n${ticket.body}`.slice(0, 12_000);
}

export async function deskPickupTicket(input: {
  text: string;
  ticketId?: string;
  candidates: string[];
  briefTicketIds: string[];
  jobs: JobRecord[];
  memory: MemoryPort;
  notifier: NotifierPort;
  send?: DeskSend;
  draft?: string;
}): Promise<DeskAck> {
  const resolved = await resolveDeskTicketOrAsk({
    text: input.text,
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
    candidates: input.candidates,
    briefTicketIds: input.briefTicketIds,
    notifier: input.notifier,
    ...(input.draft ? { draft: input.draft } : {}),
    allowSinglePick: true,
  });
  if (resolved.kind === "ask") return resolved.result;
  const ticketId = resolved.ticketId;

  const latest = latestByTicketId(input.jobs).get(ticketId);
  if (
    latest &&
    BLOCKING_JOB_STATUSES.has(latest.status) &&
    !isStaleJob(latest)
  ) {
    if (
      latest.status === "running" ||
      latest.status === "queued" ||
      latest.status === "pr_opened" ||
      latest.status === "pr_paused" ||
      latest.status === "needs_you"
    ) {
      // needs_you + "try again" style pickup: re-emit so runJob can continue
      // (product answers still go through answer_needs_you → Judge; this is a desk retry).
      if (latest.status === "needs_you") {
        const send = input.send ?? ((e) => inngest.send(e));
        const task = await resolveCodingTaskText({
          jobs: input.jobs,
          ticketId,
          fallback: latest.detail,
        });
        const human =
          input.text.trim() || "Retry — operator asked to continue.";
        await send({
          name: "worker/ticket.received",
          data: {
            ticketId,
            text: [
              task,
              "",
              "## Human answer",
              /^##\s*Setup blocked\b/im.test(latest.detail || "")
                ? `${human}\n(Operator asked to retry after fixing Cloud Agent setup/billing/auth.)`
                : human,
            ].join("\n"),
            ...(latest.repoUrl ? { repoUrl: latest.repoUrl } : {}),
          },
        });
        log.info("desk-actions", "pickup_ticket retry on needs_you", {
          ticket: ticketId,
        });
        return ack({
          notifier: input.notifier,
          text: input.text,
          kind: "Retry",
          ticketId,
          lead:
            input.draft?.trim() ||
            "Retrying the real ticket — not the blocker message.",
          next: "Watch for Blocked / Grill / Decision / PR ready.",
          status: "pickup_retry",
          detail: ticketId,
        });
      }
      return ack({
        notifier: input.notifier,
        text: input.text,
        kind: "Already going",
        ticketId,
        lead:
          input.draft?.trim() ||
          `This ticket is already ${latest.status.replace(/_/g, " ")}.`,
        next: "Ask what you need next, or wait for the next ping on this ticket.",
        status: "pickup_blocked",
        detail: ticketId,
      });
    }
  }

  if (latest?.status === "pr_closed") {
    const prUrl = isGitHubPrUrl(latest.detail)
      ? latest.detail
      : resolvePrUrlFromJobDetail(latest.detail);
    return ack({
      notifier: input.notifier,
      text: input.text,
      kind: "Already done",
      ticketId,
      lead: `This ticket already finished${prUrl ? ` (${prUrl})` : ""}.`,
      next: "Ask for intake to start the next labeled ticket, or name another id.",
      status: "pickup_done",
      detail: ticketId,
    });
  }

  if (
    latest &&
    (latest.status === "archived" || latest.status === "ignored_noise")
  ) {
    await input.memory.saveJob({
      eventId: `desk-pickup-unblock-${ticketId}-${Date.now()}`,
      status: "abandoned",
      detail: `desk pickup_ticket — unblocking after ${latest.status}`,
      createdAt: new Date().toISOString(),
      ticketId,
      ...(latest.repoUrl ? { repoUrl: latest.repoUrl } : {}),
    });
  }

  let ticket;
  try {
    ticket = await fetchTicketById({ ticketId });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return ack({
      notifier: input.notifier,
      text: input.text,
      title: `Re · ${ticketId}`,
      ticketId,
      body: `Could not pick up ${ticketId}: ${message}`,
      status: "pickup_failed",
      detail: ticketId,
    });
  }

  const send = input.send ?? ((e) => inngest.send(e));
  await send({
    name: "worker/ticket.received",
    data: {
      ticketId: ticket.id,
      repoUrl: ticket.repoUrl,
      text: ticketText(ticket),
      ...(ticket.url ? { url: ticket.url } : {}),
    },
  });
  log.info("desk-actions", "pickup_ticket emitted", { ticket: ticketId });
  return ack({
    notifier: input.notifier,
    text: input.text,
    kind: "Pickup",
    ticketId,
    lead: ticket.title.slice(0, 160) || "Queued for the factory.",
    next: "Classify → grill/orient if needed → coding. Reply here if anything blocks.",
    status: "pickup_queued",
    detail: ticketId,
  });
}

export async function deskPrioritizeTicket(input: {
  text: string;
  ticketId?: string;
  candidates: string[];
  briefTicketIds: string[];
  jobs: JobRecord[];
  memory: MemoryPort;
  notifier: NotifierPort;
  send?: DeskSend;
  draft?: string;
}): Promise<DeskAck> {
  const resolved = await resolveDeskTicketOrAsk({
    text: input.text,
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
    candidates: input.candidates,
    briefTicketIds: input.briefTicketIds,
    notifier: input.notifier,
    ...(input.draft ? { draft: input.draft } : {}),
    allowSinglePick: true,
  });
  if (resolved.kind === "ask") return resolved.result;
  const ticketId = resolved.ticketId;
  const latest = latestByTicketId(input.jobs).get(ticketId);
  if (!latest) {
    return ack({
      notifier: input.notifier,
      text: input.text,
      title: `Re · ${ticketId}`,
      ticketId,
      body: `No remembered job for ${ticketId}. Say pick up ${ticketId} first.`,
      status: "prioritize_missing",
      detail: ticketId,
    });
  }

  if (latest.status === "pr_closed") {
    return ack({
      notifier: input.notifier,
      text: input.text,
      title: `Re · ${ticketId}`,
      ticketId,
      body: `${ticketId} is pr closed — say pick up ${ticketId} to restart, not prioritize.`,
      status: "prioritize_blocked",
      detail: ticketId,
    });
  }

  const priority: Priority = "P0";
  const selfRunning = latest.status === "running" && !isStaleJob(latest);
  const liveSeat =
    latest.status === "running" ||
    latest.status === "pr_opened" ||
    latest.status === "pr_paused" ||
    latest.status === "needs_you";

  // Bump P0 in place for live/queued work (queued keeps blocking until we re-emit below).
  await input.memory.saveJob({
    ...latest,
    eventId: `desk-priority-${ticketId}-${Date.now()}`,
    status:
      latest.status === "archived" || latest.status === "abandoned"
        ? "queued"
        : latest.status,
    priority,
    createdAt:
      latest.status === "queued" ||
      latest.status === "archived" ||
      latest.status === "abandoned"
        ? new Date(
            Math.min(Date.parse(latest.createdAt) || Date.now(), Date.now()) -
              120_000,
          ).toISOString()
        : new Date().toISOString(),
    detail: isGitHubPrUrl(latest.detail)
      ? latest.detail
      : `desk prioritize P0 — was ${latest.status}: ${latest.detail}`.slice(
          0,
          500,
        ),
    ticketId,
  });

  const settings = await getEffectiveSettings();
  const seats = settings.maxCloudAgentSeats;
  let jobsNow = await input.memory.listJobs();
  const running = listActiveRunning(jobsNow);
  const others = running.filter((j) => j.ticketId && j.ticketId !== ticketId);
  const free = Math.max(0, seats - running.length);
  let parked: string | null = null;

  // Leave runners alone unless no seat and this ticket needs one.
  if (!selfRunning && free === 0 && others.length > 0) {
    const ranked = rankRunningForSeats(others);
    const victim = ranked[ranked.length - 1]!;
    const victimId = victim.ticketId;
    if (victimId) {
      const archived = await archiveRememberedJob({
        memory: input.memory,
        ticketId: victimId,
      });
      parked = victimId;
      if (archived.error) {
        log.warn("desk-actions", "Seat-steal archive incomplete", {
          ticket: victimId,
          error: archived.error,
        });
      }
    }
    jobsNow = await input.memory.listJobs();
  }

  const after = latestByTicketId(jobsNow).get(ticketId);
  const send = input.send ?? ((e) => inngest.send(e));
  let restarted = false;

  // Kick off coding when this ticket is not already holding a live seat:
  // clear blocking queued/abandoned/archived then emit (same pattern as pickup).
  if (
    after?.repoUrl &&
    !liveSeat &&
    after.status !== "running"
  ) {
    const taskText =
      (await resolveCodingTaskText({
        jobs: jobsNow,
        ticketId,
        fallback:
          after.detail && !/^https?:\/\//i.test(after.detail)
            ? after.detail
            : `${ticketId}: prioritized (P0)`,
      })) || `${ticketId}: prioritized (P0)`;
    if (BLOCKING_JOB_STATUSES.has(after.status)) {
      await input.memory.saveJob({
        ...after,
        eventId: `desk-priority-unblock-${ticketId}-${Date.now()}`,
        status: "abandoned",
        detail: `desk prioritize — releasing ${after.status} claim for P0 restart`,
        createdAt: new Date().toISOString(),
        ticketId,
        priority,
      });
    }
    await send({
      name: "worker/ticket.received",
      data: {
        ticketId,
        repoUrl: after.repoUrl,
        text: [
          taskText,
          "",
          "## Human answer",
          "Prioritized P0 — operator asked to restart coding.",
        ].join("\n"),
      },
    });
    restarted = true;
  }

  const inUse = countActiveRunning(await input.memory.listJobs());
  const lines = [
    `Set ${ticketId} to P0.`,
    parked
      ? `No free seat — archived competing work on ${parked} so this can run.`
      : selfRunning || liveSeat
        ? `Already ${latest.status.replace(/_/g, " ")} — priority bumped; left other runners alone.`
        : `Seats: ${inUse}/${seats} in use — left other runners alone.`,
    restarted ? "Emitted a fresh ticket.received so runJob can claim a seat." : null,
  ].filter(Boolean);
  return ack({
    notifier: input.notifier,
    text: input.text,
    title: `Prioritize · ${ticketId}`,
    ticketId,
    body: lines.join("\n"),
    status: "prioritized",
    detail: ticketId,
  });
}

export async function deskClosePr(input: {
  text: string;
  ticketId?: string;
  candidates: string[];
  briefTicketIds: string[];
  jobs: JobRecord[];
  memory: MemoryPort;
  notifier: NotifierPort;
  draft?: string;
}): Promise<DeskAck> {
  // Hard guard: never treat "merge" as close.
  if (/\bmerge\b/i.test(input.text) && !/\bclose\b/i.test(input.text)) {
    return ack({
      notifier: input.notifier,
      text: input.text,
      title: "Factory",
      body: "I cannot merge PRs from chat. Say close the PR if you want it closed (not merged), or merge on GitHub yourself.",
      status: "merge_refused",
    });
  }
  const resolved = await resolveDeskTicketOrAsk({
    text: input.text,
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
    candidates: input.candidates,
    briefTicketIds: input.briefTicketIds,
    notifier: input.notifier,
    ...(input.draft ? { draft: input.draft } : {}),
    allowSinglePick: true,
  });
  if (resolved.kind === "ask") return resolved.result;
  const ticketId = resolved.ticketId;
  const latest = latestByTicketId(input.jobs).get(ticketId);
  const prUrl =
    resolvePrUrlFromJobDetail(latest?.detail) ??
    (latest && isGitHubPrUrl(latest.detail) ? latest.detail : null);
  if (!prUrl) {
    return ack({
      notifier: input.notifier,
      text: input.text,
      title: `Re · ${ticketId}`,
      ticketId,
      body: `No open PR URL on file for ${ticketId}.`,
      status: "close_pr_missing",
      detail: ticketId,
    });
  }

  try {
    const closed = await closePullRequest({ prUrl });
    await input.memory.saveJob({
      eventId: `desk-close-pr-${ticketId}-${Date.now()}`,
      status: "pr_closed",
      detail: closed.prUrl,
      createdAt: new Date().toISOString(),
      ticketId,
      ...(latest?.repoUrl ? { repoUrl: latest.repoUrl } : {}),
      ...(latest?.agentId ? { agentId: latest.agentId } : {}),
      ...(latest?.agentUrl ? { agentUrl: latest.agentUrl } : {}),
      ...(latest?.branch ? { branch: latest.branch } : {}),
    });
    return ack({
      notifier: input.notifier,
      text: input.text,
      title: `Closed · ${ticketId}`,
      ticketId,
      body: `Closed PR #${closed.number} for ${ticketId} (not merged).\n${closed.prUrl}`,
      status: "pr_closed_desk",
      detail: ticketId,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return ack({
      notifier: input.notifier,
      text: input.text,
      title: `Re · ${ticketId}`,
      ticketId,
      body: `Could not close PR for ${ticketId}: ${message}`,
      status: "close_pr_failed",
      detail: ticketId,
    });
  }
}

/**
 * Look up an existing open GitHub PR for the ticket and attach it as pr_opened.
 * Never asks the human to paste a URL.
 */
export async function deskSyncPr(input: {
  text: string;
  ticketId?: string;
  candidates: string[];
  briefTicketIds: string[];
  jobs: JobRecord[];
  memory: MemoryPort;
  notifier: NotifierPort;
  draft?: string;
}): Promise<DeskAck> {
  const resolved = await resolveDeskTicketOrAsk({
    text: input.text,
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
    candidates: input.candidates,
    briefTicketIds: input.briefTicketIds,
    notifier: input.notifier,
    ...(input.draft ? { draft: input.draft } : {}),
    allowSinglePick: true,
  });
  if (resolved.kind === "ask") return resolved.result;
  const ticketId = resolved.ticketId;
  const latest = latestByTicketId(input.jobs).get(ticketId);
  const already =
    resolvePrUrlFromJobDetail(latest?.detail) ??
    (latest && isGitHubPrUrl(latest.detail) ? latest.detail.trim() : undefined);
  if (
    already &&
    (latest?.status === "pr_opened" || latest?.status === "pr_paused")
  ) {
    return ack({
      notifier: input.notifier,
      text: input.text,
      kind: "Linked",
      ticketId,
      lead: `Already tracking ${already} for ${ticketId}.`,
      next: "Say if you want more coding on it, or close the PR.",
      status: "sync_pr_already",
      detail: ticketId,
    });
  }

  const repoUrl =
    latest?.repoUrl ||
    (() => {
      const p = parseGithubTicketId(ticketId);
      return p ? githubCodingRepoUrl(`${p.owner}/${p.repo}`) : undefined;
    })();

  const pastedPr = input.text.match(
    /https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/\d+/i,
  )?.[0];
  if (pastedPr) {
    const parsed = parseGitHubPrUrl(pastedPr);
    const ticketParsed = parseGithubTicketId(ticketId);
    if (
      parsed &&
      ticketParsed &&
      parsed.owner.toLowerCase() === ticketParsed.owner.toLowerCase() &&
      parsed.repo.toLowerCase() === ticketParsed.repo.toLowerCase()
    ) {
      const prMeta = await fetchPullRequest({
        owner: parsed.owner,
        repo: parsed.repo,
        number: parsed.number,
      });
      const merged = prMeta?.merged ?? false;
      await input.memory.saveJob({
        eventId: `desk-sync-pr-url-${ticketId}-${Date.now()}`,
        status: merged ? "pr_closed" : "pr_opened",
        detail: pastedPr,
        createdAt: new Date().toISOString(),
        ticketId,
        ...(repoUrl ? { repoUrl } : {}),
        ...(prMeta?.headRef ? { branch: prMeta.headRef } : {}),
        ...(latest?.agentId ? { agentId: latest.agentId } : {}),
        ...(latest?.summary ? { summary: latest.summary } : {}),
        ...(latest?.blurb ? { blurb: latest.blurb } : {}),
      });
      return ack({
        notifier: input.notifier,
        text: input.text,
        kind: merged ? "Merged" : "Linked",
        ticketId,
        lead: merged
          ? `PR #${parsed.number} is merged — ${ticketId} is marked done here.`
          : `Linked open PR #${parsed.number} to ${ticketId}.`,
        next: merged
          ? "Ask for intake to start the next labeled ticket."
          : "Say if you want more coding on it.",
        status: merged ? "sync_pr_merged" : "sync_pr_linked",
        detail: ticketId,
      });
    }
  }

  try {
    const found = await findOpenPrForTicket({
      ticketId,
      ...(repoUrl ? { repoUrl } : {}),
    });
    if (!found) {
      const merged = await findMergedPrForTicket({
        ticketId,
        ...(repoUrl ? { repoUrl } : {}),
      });
      if (merged) {
        await input.memory.saveJob({
          eventId: `desk-sync-pr-merged-${ticketId}-${Date.now()}`,
          status: "pr_closed",
          detail: merged.prUrl,
          createdAt: new Date().toISOString(),
          ticketId,
          ...(repoUrl ? { repoUrl } : {}),
          ...(merged.headRef ? { branch: merged.headRef } : {}),
          ...(latest?.summary ? { summary: latest.summary } : {}),
          ...(latest?.blurb ? { blurb: latest.blurb } : {}),
        });
        return ack({
          notifier: input.notifier,
          text: input.text,
          kind: "Merged",
          ticketId,
          lead: `PR #${merged.number} for ${ticketId} is already merged on GitHub.`,
          next: "Ask for intake to start the next labeled ticket.",
          status: "sync_pr_merged",
          detail: ticketId,
        });
      }
      return ack({
        notifier: input.notifier,
        text: input.text,
        kind: "No PR found",
        ticketId,
        lead: `No open PR on GitHub matches ${ticketId} right now.`,
        next: "Retry coding so we open one, or say which PR number if it exists under another title.",
        status: "sync_pr_missing",
        detail: ticketId,
      });
    }

    let ownerRepo = repoUrl;
    try {
      if (repoUrl) {
        const { owner, repo } = parseOwnerRepo(repoUrl);
        ownerRepo = githubCodingRepoUrl(`${owner}/${repo}`);
      }
    } catch {
      /* keep */
    }

    await input.memory.saveJob({
      eventId: `desk-sync-pr-${ticketId}-${Date.now()}`,
      status: "pr_opened",
      detail: found.prUrl,
      createdAt: new Date().toISOString(),
      ticketId,
      ...(ownerRepo ? { repoUrl: ownerRepo } : {}),
      ...(latest?.agentId ? { agentId: latest.agentId } : {}),
      ...(latest?.agentUrl ? { agentUrl: latest.agentUrl } : {}),
      ...(found.headRef || latest?.branch
        ? { branch: found.headRef || latest?.branch }
        : {}),
      ...(latest?.summary ? { summary: latest.summary } : {}),
      ...(latest?.blurb ? { blurb: latest.blurb } : {}),
    });

    return ack({
      notifier: input.notifier,
      text: input.text,
      kind: "Linked",
      ticketId,
      lead: `Found and linked PR #${found.number} for ${ticketId}.`,
      detailLines: [found.title.slice(0, 120), found.prUrl],
      next: "It's in the review queue from here. Say if you want more coding on it.",
      status: "sync_pr_linked",
      detail: ticketId,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return ack({
      notifier: input.notifier,
      text: input.text,
      kind: "Lookup failed",
      ticketId,
      lead: `Could not look up PRs for ${ticketId}: ${message.slice(0, 160)}`,
      status: "sync_pr_failed",
      detail: ticketId,
    });
  }
}

export async function deskCommentPr(input: {
  text: string;
  ticketId?: string;
  candidates: string[];
  briefTicketIds: string[];
  jobs: JobRecord[];
  notifier: NotifierPort;
  prComment?: string;
  draft?: string;
}): Promise<DeskAck> {
  const resolved = await resolveDeskTicketOrAsk({
    text: input.text,
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
    candidates: input.candidates,
    briefTicketIds: input.briefTicketIds,
    notifier: input.notifier,
    ...(input.draft ? { draft: input.draft } : {}),
    allowSinglePick: true,
  });
  if (resolved.kind === "ask") return resolved.result;
  const ticketId = resolved.ticketId;
  const latest = latestByTicketId(input.jobs).get(ticketId);
  const prUrl = resolvePrUrlFromJobDetail(latest?.detail);
  if (!prUrl) {
    return ack({
      notifier: input.notifier,
      text: input.text,
      title: `Re · ${ticketId}`,
      ticketId,
      body: `No PR URL on file for ${ticketId} — cannot comment.`,
      status: "comment_pr_missing",
      detail: ticketId,
    });
  }

  const body =
    input.prComment?.trim() ||
    input.text
      .replace(
        /^\s*(please\s+)?(comment|leave a comment|post)\s+(on\s+)?(the\s+)?(pr|pull request)\s*(for\s+\S+)?\s*[:\-]?\s*/i,
        "",
      )
      .trim() ||
    input.text.trim();

  try {
    const posted = await commentOnPullRequest({ prUrl, body });
    return ack({
      notifier: input.notifier,
      text: input.text,
      title: `Commented · ${ticketId}`,
      ticketId,
      body: `Posted comment on PR #${posted.number} for ${ticketId}.\n${posted.commentUrl}`,
      status: "pr_commented",
      detail: ticketId,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return ack({
      notifier: input.notifier,
      text: input.text,
      title: `Re · ${ticketId}`,
      ticketId,
      body: `Could not comment on PR for ${ticketId}: ${message}`,
      status: "comment_pr_failed",
      detail: ticketId,
    });
  }
}

export async function deskRunIntake(input: {
  text: string;
  memory: MemoryPort;
  notifier: NotifierPort;
  send?: DeskSend;
}): Promise<DeskAck> {
  if (!(await isAcceptingWork())) {
    if (looksLikeFactoryStartIntent(input.text)) {
      await setRunState("running");
      log.info("desk-actions", "Telegram start — factory runState → running");
    } else {
      return ack({
        notifier: input.notifier,
        text: input.text,
        kind: "Intake",
        lead: "Factory is paused or stopped — intake did not run.",
        next: 'Say "restart factory and intake" from here, or tap Start on the Desk.',
        status: "intake_skipped",
      });
    }
  }
  const send = input.send ?? ((e) => inngest.send(e));
  const result = await pollAndSendTickets({
    memory: input.memory,
    send,
  });
  if ("skippedNotRunning" in result && result.skippedNotRunning) {
    return ack({
      notifier: input.notifier,
      text: input.text,
      kind: "Intake",
      lead: "Factory is not running — intake skipped.",
      next: "Start the factory, then retry intake.",
      status: "intake_skipped",
    });
  }
  const pickedIds = result.picked.map((p) => p.id);
  const skipped = result.skipped ?? [];
  const detailLines: string[] = [];
  if (result.count && pickedIds.length) {
    detailLines.push(`Started ${result.count}: ${pickedIds.join(", ")}`);
  } else {
    detailLines.push("Started 0 new tickets");
  }
  if (Array.isArray(skipped) && skipped.length) {
    for (const s of skipped.slice(0, 4)) {
      const id =
        typeof s === "object" && s && "id" in s ? String(s.id) : String(s);
      const reason =
        typeof s === "object" && s && "reason" in s
          ? String((s as { reason?: string }).reason || "")
          : "";
      detailLines.push(
        reason ? `Skipped ${id} — ${reason}` : `Skipped ${id}`,
      );
    }
    if (skipped.length > 4) {
      detailLines.push(`…and ${skipped.length - 4} more skipped`);
    }
  } else if (result.skippedCount) {
    detailLines.push(`Skipped ${result.skippedCount}`);
  }
  return ack({
    notifier: input.notifier,
    text: input.text,
    kind: "Intake",
    lead: result.count
      ? `Picked up ${result.count} new ticket${result.count === 1 ? "" : "s"}.`
      : "Nothing new to start.",
    detailLines,
    next: result.count
      ? "Watch Telegram for Grill / Decision / Blocked pings as each ticket moves."
      : "Labeled issues are already in progress, waiting on you, or have a PR.",
    status: "intake_ran",
    detail: String(result.count),
  });
}

export async function deskUnarchiveTicket(input: {
  text: string;
  ticketId?: string;
  candidates: string[];
  briefTicketIds: string[];
  memory: MemoryPort;
  notifier: NotifierPort;
  draft?: string;
}): Promise<DeskAck> {
  const resolved = await resolveDeskTicketOrAsk({
    text: input.text,
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
    candidates: input.candidates,
    briefTicketIds: input.briefTicketIds,
    notifier: input.notifier,
    ...(input.draft ? { draft: input.draft } : {}),
    allowSinglePick: true,
  });
  if (resolved.kind === "ask") return resolved.result;
  const ticketId = resolved.ticketId;
  const result = await unarchiveRememberedJob({
    memory: input.memory,
    ticketId,
  });
  if (result.error === "job not found") {
    return ack({
      notifier: input.notifier,
      text: input.text,
      title: `Re · ${ticketId}`,
      ticketId,
      body: `No remembered job for ${ticketId}.`,
      status: "unarchive_missing",
      detail: ticketId,
    });
  }
  if (result.alreadyActive) {
    return ack({
      notifier: input.notifier,
      text: input.text,
      title: `Re · ${ticketId}`,
      ticketId,
      body: `${ticketId} is already ${result.restoredStatus?.replace(/_/g, " ") ?? "active"} (not archived).`,
      status: "unarchive_noop",
      detail: ticketId,
    });
  }
  return ack({
    notifier: input.notifier,
    text: input.text,
    title: `Unarchived · ${ticketId}`,
    ticketId,
    body: [
      `Unarchived ${ticketId} → ${result.restoredStatus?.replace(/_/g, " ")}.`,
      result.agentUnarchived
        ? "Cloud Agent unarchived — can accept runs again."
        : result.agentId
          ? "Job restored; Cloud Agent unarchive may have failed — check operator."
          : "Job restored (no Cloud Agent id on file).",
    ].join("\n"),
    status: "unarchived",
    detail: ticketId,
  });
}

/** On-demand plain-English ticket brief (+ link digests). Does not block coding. */
export async function deskOrientTicket(input: {
  text: string;
  ticketId?: string;
  candidates: string[];
  briefTicketIds: string[];
  jobs: JobRecord[];
  memory: MemoryPort;
  notifier: NotifierPort;
  draft?: string;
}): Promise<DeskAck> {
  const resolved = await resolveDeskTicketOrAsk({
    text: input.text,
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
    candidates: input.candidates,
    briefTicketIds: input.briefTicketIds,
    notifier: input.notifier,
    ...(input.draft ? { draft: input.draft } : {}),
    allowSinglePick: true,
  });
  if (resolved.kind === "ask") return resolved.result;
  const ticketId = resolved.ticketId;

  let source = taskTextForTicket(input.jobs, ticketId, "");
  if (!source.trim()) {
    try {
      const live = await fetchTicketById({ ticketId });
      source = ticketText(live);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return ack({
        notifier: input.notifier,
        text: input.text,
        title: `Brief · ${ticketId}`,
        ticketId,
        body: `Could not load ${ticketId} for a brief: ${message}`,
        status: "orient_failed",
        detail: ticketId,
      });
    }
  }

  const brief = await produceOrientBrief({ ticketText: source });
  if (!brief.briefMarkdown.trim()) {
    return ack({
      notifier: input.notifier,
      text: input.text,
      kind: "Brief",
      ticketId,
      lead: `Could not produce a brief for ${ticketId} right now.`,
      next: "Try again, or open the ticket on GitHub.",
      status: "orient_empty",
      detail: ticketId,
    });
  }

  const ask = formatOrientAsk({
    briefMarkdown: brief.briefMarkdown,
    ticketPreview: ticketOneLiner(source),
  });
  const { buildNeedsYouNotify } = await import("../operatorNotify.ts");
  const ping = buildNeedsYouNotify({
    ticketId,
    ask,
    summary: brief.summary,
  });
  log.info("desk-actions", "orient_ticket", { ticket: ticketId });
  await appendBriefThread({
    focusTicketId: ticketId,
    clearPendingPick: true,
    human: input.text,
    assistant: brief.briefMarkdown.slice(0, 1200),
  });
  await input.notifier.notify({
    title: ping.title,
    body: ping.body,
    bodyIsHtml: true,
    ticketId,
    ...(ping.choices?.length ? { choices: ping.choices } : {}),
  });
  return { status: "orient_sent", detail: ticketId };
}
