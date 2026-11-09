/**
 * Short factory status for Telegram (on-demand "what's next?" / morning briefing).
 */
import type { JobRecord, MemoryPort } from "./ports.ts";
import { getSpendBreakdown } from "./budget.ts";
import { listPendingDigests } from "./digest.ts";
import { contextFor, enrichJobContexts } from "./briefingEnrich.ts";
import {
  actionableCard,
  collectJobLinks,
  formatSpendSection,
  formatStartHere,
  formatTicketSpendLine,
  shortSummary,
  sortByPriority,
  spacedCards,
  ticketLabel,
} from "./humanBrief.ts";
import { isStaleJob, latestByTicketId } from "./jobState.ts";
import { isRealTrackerTicketId } from "./githubTicketId.ts";
import { getActive } from "./workspace.ts";
import {
  blocks,
  bold,
  bullet,
  code,
  esc,
  labeledUrl,
  section,
} from "./telegramFormat.ts";

function isOurPullRequest(detail: string): boolean {
  if (/github\.com\/example\//i.test(detail)) return false;
  return /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/i.test(detail);
}

/** Real tracker tickets (owner/repo#N, legacy GH-18, PROJ-12) — skip local demo ids. */
export function isRealTicket(job: JobRecord): boolean {
  return isRealTrackerTicketId(job.ticketId ?? "");
}

function spendForTicket(
  ticketId: string,
  spend: Awaited<ReturnType<typeof getSpendBreakdown>>,
): string | undefined {
  const row = spend.tickets.find((t) => t.ticketId === ticketId);
  if (!row) return undefined;
  return formatTicketSpendLine({
    cursorUsd: row.cursorUsd,
    typesafeUsd: row.typesafeUsd,
  });
}

export async function buildFactoryStatusBody(
  memory: MemoryPort,
): Promise<{ title: string; body: string; bodyIsHtml: true }> {
  const jobs = await memory.listJobs();
  const latest = [...latestByTicketId(jobs).values()].filter(isRealTicket);
  const { runState } = await getActive();

  const ready = sortByPriority(
    latest.filter(
      (job) => job.status === "pr_opened" && isOurPullRequest(job.detail),
    ),
  );
  const needsYou = sortByPriority(
    latest.filter((job) => job.status === "needs_you"),
  );
  const paused = sortByPriority(
    latest.filter((job) => job.status === "paused_budget"),
  );
  const queued = sortByPriority(
    latest.filter((job) => job.status === "queued" && !isStaleJob(job)),
  );
  const running = sortByPriority(
    latest.filter((job) => job.status === "running" && !isStaleJob(job)),
  );

  const digests = await listPendingDigests();
  const spend = await getSpendBreakdown();

  const contexts = await enrichJobContexts([
    ...needsYou,
    ...paused,
    ...ready,
    ...running,
    ...queued,
  ]);

  const doNowCount = needsYou.length + paused.length;

  const glance = [
    section("At a glance"),
    bullet(`Factory: ${code(runState)}`),
    bullet(`Do now: ${bold(String(doNowCount))}`),
    bullet(`Review when ready: ${bold(String(ready.length))}`),
    bullet(
      `Later / in flight: ${bold(String(running.length + queued.length + digests.length))}`,
    ),
    bullet(
      `Desk: ask about a ticket, or send a coding instruction — questions do not steer the live coder.`,
    ),
  ].join("\n");

  const parts: string[] = [`${glance}\n\n${await formatSpendSection()}`];

  let startHere: string;
  if (needsYou[0] != null) {
    const ctx = contextFor(needsYou[0], contexts);
    startHere = formatStartHere({
      action: `Answer ${ticketLabel(needsYou[0])} — this is blocking right now.`,
      detail: ctx.blurb ?? ctx.summary,
    });
  } else if (paused[0] != null) {
    const ctx = contextFor(paused[0], contexts);
    startHere = formatStartHere({
      action: `Budget pause on ${ticketLabel(paused[0])} — raise the daily cap or wait.`,
      detail: ctx.blurb ?? ctx.summary ?? shortSummary(paused[0].detail),
    });
  } else if (running[0] != null) {
    const ctx = contextFor(running[0], contexts);
    startHere = formatStartHere({
      action: `Wait on ${ticketLabel(running[0])} — ask the desk about it, or send an explicit coding instruction to steer.`,
      detail: ctx.blurb ?? ctx.summary,
    });
  } else if (queued[0] != null) {
    const ctx = contextFor(queued[0], contexts);
    startHere = formatStartHere({
      action: `Nothing to tap — queue will drain ${ticketLabel(queued[0])}.`,
      detail: ctx.blurb ?? ctx.summary,
    });
  } else if (ready[0] != null) {
    const ctx = contextFor(ready[0], contexts);
    const readyLinks = collectJobLinks(ready[0]);
    const prOrAny =
      readyLinks.find((l) => /\/pull\//i.test(l.url)) ?? readyLinks[0];
    startHere = formatStartHere({
      action: `Start with #1 — ${ticketLabel(ready[0])} (then 2, 3, … in the list below).`,
      detail: ctx.blurb ?? ctx.summary,
      trailingHtml: prOrAny ? labeledUrl(prOrAny.url) : undefined,
    });
  } else if (runState !== "running") {
    startHere = formatStartHere({
      action: "Start the factory in the operator UI.",
    });
  } else {
    startHere = formatStartHere({
      action: "Nothing waiting — open a labeled ticket when ready.",
    });
  }
  parts.push(startHere);

  if (doNowCount > 0) {
    const cards = [
      ...needsYou.map((job, i) => {
        const ctx = contextFor(job, contexts);
        return actionableCard({
          ticket: ticketLabel(job),
          links: collectJobLinks(job),
          rank: i + 1,
          summary: ctx.summary,
          blurb: ctx.blurb,
          priority: job.priority,
          spendLine: spendForTicket(ticketLabel(job), spend),
        });
      }),
      ...paused.map((job, i) => {
        const ctx = contextFor(job, contexts);
        return actionableCard({
          ticket: ticketLabel(job),
          links: collectJobLinks(job),
          rank: needsYou.length + i + 1,
          summary: ctx.summary ?? shortSummary(job.detail),
          blurb: ctx.blurb,
          priority: job.priority,
          trailingHtml: esc("Budget pause"),
          spendLine: spendForTicket(ticketLabel(job), spend),
        });
      }),
    ];
    parts.push(
      `${section("Do now")}\n${esc("In this order — start at 1.")}\n\n${spacedCards(...cards)}`,
    );
  }

  if (ready.length > 0) {
    const cards = ready.map((job, i) => {
      const ctx = contextFor(job, contexts);
      return actionableCard({
        ticket: ticketLabel(job),
        links: collectJobLinks(job),
        rank: i + 1,
        summary: ctx.summary,
        blurb: ctx.blurb,
        priority: job.priority,
        spendLine: spendForTicket(ticketLabel(job), spend),
      });
    });
    parts.push(
      `${section("Review when ready")}\n${esc("In this order — start at 1 (priority first, then oldest).")}\n\n${spacedCards(...cards)}`,
    );
  }

  const laterCards: string[] = [];
  for (const job of running) {
    const ctx = contextFor(job, contexts);
    laterCards.push(
      actionableCard({
        ticket: ticketLabel(job),
        links: collectJobLinks(job),
        summary: ctx.summary,
        blurb: ctx.blurb,
        priority: job.priority,
        trailingHtml: esc(job.agentId ? "Cloud Agent Coder" : "Starting…"),
        spendLine: spendForTicket(ticketLabel(job), spend),
      }),
    );
  }
  for (const job of queued) {
    const ctx = contextFor(job, contexts);
    laterCards.push(
      actionableCard({
        ticket: ticketLabel(job),
        links: collectJobLinks(job),
        summary: ctx.summary,
        blurb: ctx.blurb,
        priority: job.priority,
        trailingHtml: esc("Queued"),
        spendLine: spendForTicket(ticketLabel(job), spend),
      }),
    );
  }
  if (laterCards.length > 0) {
    parts.push(
      `${section("Later / in flight")}\n\n${spacedCards(...laterCards)}`,
    );
  }

  return {
    title: "Factory status",
    body: blocks(...parts),
    bodyIsHtml: true,
  };
}

/** Telegram / iOS often send curly apostrophes — normalize before matching. */
function normalizeAskText(text: string): string {
  return text
    .trim()
    .replace(/[\u2018\u2019\u2032\u00B4]/g, "'")
    .replace(/[\u201C\u201D]/g, '"');
}

/**
 * Legacy heuristic for status-shaped asks.
 * Notifier Q&A no longer uses this to skip the Manager LLM — kept for unit tests
 * and any callers that still want a cheap shape check.
 */
export function looksLikeStatusAsk(text: string): boolean {
  const t = normalizeAskText(text);
  if (!t) return false;
  // Factory pulse — must not fall through to needs_you / brief Q&A.
  if (
    /\b(?:what(?:'s| is)?\s+next|any\s+update|status|progress|where\s+are\s+we|what(?:'s| is)?\s+going\s+on)\b/i.test(
      t,
    ) ||
    /\b(?:what(?:'s| is)?\s+(?:currently\s+)?running|anything\s+running|any(?:thing)?\s+running|nothing\s+(?:is\s+)?running|still\s+running|is\s+(?:anything|something|nothing)\s+running)\b/i.test(
      t,
    ) ||
    /\b(?:any(?:thing)?\s+blocking|what(?:'s| is)?\s+blocking|blocked|stuck)\b/i.test(
      t,
    ) ||
    /\b(?:how\s+(?:do\s+i\s+|to\s+|can\s+i\s+)?merge|merge\s+(?:the\s+|a\s+)?stack(?:ed)?|merge\s+guide|ready\s+to\s+merge)\b/i.test(
      t,
    ) ||
    /\bmerge\b.*\bstack(?:ed)?\b|\bstack(?:ed)?\b.*\bmerge\b/i.test(t) ||
    /\bwhat(?:'s| is)?\s+the\s+(?:factory\s+)?(?:doing|status)\b/i.test(t)
  ) {
    return true;
  }
  if (/^(hi|hello|hey|yo)\b/i.test(t) && t.length < 40) return true;
  return false;
}
