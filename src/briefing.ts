import type { JobRecord, MemoryPort, NotifierPort } from "./ports.ts";
import { getSpendBreakdown } from "./budget.ts";
import { resolveCloudAgentUrl } from "./cloudAgentUrl.ts";
import {
  listPendingDigests,
  markDigestsDelivered,
} from "./digest.ts";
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
  ticketIssueUrl,
  ticketLabel,
} from "./humanBrief.ts";
import { isStaleJob, latestByTicketId } from "./jobState.ts";
import {
  type LastBriefItem,
  saveLastBrief,
} from "./lastBrief.ts";
import { loadStackedPrManifest, stackedPrPositionLabel } from "./stackedPrs.ts";
import { loadHealthState } from "./healthState.ts";
import { log } from "./log.ts";
import { isRealTicket } from "./factoryStatus.ts";
import { recallJournal } from "./journalRecall.ts";
import {
  blocks,
  bold,
  bullet,
  esc,
  labeledUrl,
  section,
} from "./telegramFormat.ts";

function isOurPullRequest(detail: string): boolean {
  if (/github\.com\/example\//i.test(detail)) return false;
  return /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/i.test(detail);
}

function agentFields(
  job: JobRecord,
): Pick<LastBriefItem, "agentId" | "agentUrl"> {
  const agentUrl = resolveCloudAgentUrl(job);
  return {
    ...(job.agentId ? { agentId: job.agentId } : {}),
    ...(agentUrl ? { agentUrl } : {}),
  };
}

async function stackTrailing(job: JobRecord): Promise<string | undefined> {
  const id = ticketLabel(job);
  if (!id) return undefined;
  const stack = await loadStackedPrManifest(id);
  if (!stack) return undefined;
  const idx = job.stackedPrLayer ?? stack.layers.find((l) => l.prUrl === job.detail)?.index;
  if (idx != null) return esc(stackedPrPositionLabel(stack, idx));
  return esc(`${id} · stack ${stack.layers.length} layers`);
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

/** One short morning digest: do now → review → later, with titles + priority. */
export async function sendMorningBriefing({
  memory,
  notifier,
}: {
  memory: MemoryPort;
  notifier: NotifierPort;
}): Promise<void> {
  const jobs = await memory.listJobs();
  const latest = [...latestByTicketId(jobs).values()].filter(isRealTicket);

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
  const laterCount = running.length + queued.length + digests.length;

  const glanceLines = [
    section("At a glance"),
    bullet(`Do now: ${bold(String(doNowCount))}`),
    bullet(`Review when ready: ${bold(String(ready.length))}`),
    bullet(`Later / in flight: ${bold(String(laterCount))}`),
  ];
  try {
    const night = (await loadHealthState()).nights[0];
    if (night) {
      const mark = night.ok ? "green" : `red (${night.failed.join(", ") || "failed"})`;
      glanceLines.push(bullet(`Health: ${bold(mark)}`));
    }
  } catch (error) {
    log.warn("briefing", "Health line skipped", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  try {
    const hits = await recallJournal({
      query: "yesterday",
      limit: 5,
    });
    if (hits && !hits.startsWith("(no journal")) {
      glanceLines.push(section("Since yesterday"));
      for (const line of hits.split("\n").slice(0, 5)) {
        glanceLines.push(bullet(esc(line)));
      }
    }
  } catch (error) {
    log.warn("briefing", "Journal recall skipped", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  const glance = glanceLines.join("\n");

  // Glance → spend → start here first, so the action survives even when
  // Telegram splits a long review list across follow-up messages.
  const parts: string[] = [`${glance}\n\n${await formatSpendSection()}`];
  const briefItems: LastBriefItem[] = [];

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
  } else if (running[0] != null) {
    const ctx = contextFor(running[0], contexts);
    startHere = formatStartHere({
      action: `Wait on ${ticketLabel(running[0])} (or steer it in chat).`,
      detail: ctx.blurb ?? ctx.summary,
    });
  } else if (queued[0] != null) {
    const ctx = contextFor(queued[0], contexts);
    startHere = formatStartHere({
      action: `Nothing to tap — queue will drain ${ticketLabel(queued[0])}.`,
      detail: ctx.blurb ?? ctx.summary,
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
        const links = collectJobLinks(job);
        const rank = i + 1;
        briefItems.push({
          ticketId: ticketLabel(job),
          status: job.status,
          section: "do_now",
          rank,
          ...(ctx.summary ? { summary: ctx.summary } : {}),
          ...(ctx.blurb ? { blurb: ctx.blurb } : {}),
          ...(job.priority ? { priority: job.priority } : {}),
          ...(links.find((l) => /\/pull\//i.test(l.url))?.url
            ? { prUrl: links.find((l) => /\/pull\//i.test(l.url))!.url }
            : {}),
          ...(ticketIssueUrl(ticketLabel(job), job.repoUrl)
            ? { issueUrl: ticketIssueUrl(ticketLabel(job), job.repoUrl) }
            : {}),
          ...(job.repoUrl ? { repoUrl: job.repoUrl } : {}),
          ...(job.branch ? { branch: job.branch } : {}),
          ...agentFields(job),
        });
        return actionableCard({
          ticket: ticketLabel(job),
          links,
          rank,
          summary: ctx.summary,
          blurb: ctx.blurb,
          priority: job.priority,
          spendLine: spendForTicket(ticketLabel(job), spend),
        });
      }),
      ...paused.map((job, i) => {
        const ctx = contextFor(job, contexts);
        const links = collectJobLinks(job);
        const rank = needsYou.length + i + 1;
        briefItems.push({
          ticketId: ticketLabel(job),
          status: job.status,
          section: "do_now",
          rank,
          ...(ctx.summary || job.detail
            ? { summary: ctx.summary ?? shortSummary(job.detail) }
            : {}),
          ...(ctx.blurb ? { blurb: ctx.blurb } : {}),
          ...(job.priority ? { priority: job.priority } : {}),
          ...(job.repoUrl ? { repoUrl: job.repoUrl } : {}),
        });
        return actionableCard({
          ticket: ticketLabel(job),
          links,
          rank,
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
    const cards = await Promise.all(ready.map(async (job, i) => {
      const ctx = contextFor(job, contexts);
      const links = collectJobLinks(job);
      const rank = i + 1;
      const prUrl =
        links.find((l) => /\/pull\//i.test(l.url))?.url ??
        (/\/pull\//i.test(job.detail) ? job.detail : undefined);
      briefItems.push({
        ticketId: ticketLabel(job),
        status: job.status,
        section: "review",
        rank,
        ...(ctx.summary ? { summary: ctx.summary } : {}),
        ...(ctx.blurb ? { blurb: ctx.blurb } : {}),
        ...(job.priority ? { priority: job.priority } : {}),
        ...(prUrl ? { prUrl } : {}),
        ...(ticketIssueUrl(ticketLabel(job), job.repoUrl)
          ? { issueUrl: ticketIssueUrl(ticketLabel(job), job.repoUrl) }
          : {}),
        ...(job.repoUrl ? { repoUrl: job.repoUrl } : {}),
        ...(job.branch ? { branch: job.branch } : {}),
        ...agentFields(job),
      });
      const trailing = await stackTrailing(job);
      return actionableCard({
        ticket: ticketLabel(job),
        links,
        rank,
        summary: ctx.summary,
        blurb: ctx.blurb,
        priority: job.priority,
        spendLine: spendForTicket(ticketLabel(job), spend),
        ...(trailing ? { trailingHtml: trailing } : {}),
      });
    }));
    parts.push(
      `${section("Review when ready")}\n${esc("In this order — start at 1 (priority first, then oldest).")}\n\n${spacedCards(...cards)}`,
    );
  }

  const laterCards: string[] = [];
  for (const job of running) {
    const ctx = contextFor(job, contexts);
    const links = collectJobLinks(job);
    briefItems.push({
      ticketId: ticketLabel(job),
      status: job.status,
      section: "later",
      ...(ctx.summary ? { summary: ctx.summary } : {}),
      ...(ctx.blurb ? { blurb: ctx.blurb } : {}),
      ...(job.priority ? { priority: job.priority } : {}),
      ...(job.repoUrl ? { repoUrl: job.repoUrl } : {}),
      ...(job.branch ? { branch: job.branch } : {}),
      ...agentFields(job),
    });
    laterCards.push(
      actionableCard({
        ticket: ticketLabel(job),
        links,
        summary: ctx.summary,
        blurb: ctx.blurb,
        priority: job.priority,
        trailingHtml: esc("Working now"),
        spendLine: spendForTicket(ticketLabel(job), spend),
      }),
    );
  }
  for (const job of queued) {
    const ctx = contextFor(job, contexts);
    const links = collectJobLinks(job);
    briefItems.push({
      ticketId: ticketLabel(job),
      status: job.status,
      section: "later",
      ...(ctx.summary ? { summary: ctx.summary } : {}),
      ...(ctx.blurb ? { blurb: ctx.blurb } : {}),
      ...(job.priority ? { priority: job.priority } : {}),
      ...(job.repoUrl ? { repoUrl: job.repoUrl } : {}),
    });
    laterCards.push(
      actionableCard({
        ticket: ticketLabel(job),
        links,
        summary: ctx.summary,
        blurb: ctx.blurb,
        priority: job.priority,
        trailingHtml: esc("Queued"),
        spendLine: spendForTicket(ticketLabel(job), spend),
      }),
    );
  }
  for (const item of digests) {
    briefItems.push({
      ticketId: item.outcome,
      status: "digest",
      section: "later",
      summary: shortSummary(
        item.reason ? `${item.title} (${item.reason})` : item.title,
      ),
      blurb: shortSummary(item.body.replace(/\s+/g, " "), 220),
      ...(item.priority ? { priority: item.priority } : {}),
    });
    laterCards.push(
      actionableCard({
        ticket: item.outcome,
        summary: shortSummary(
          item.reason ? `${item.title} (${item.reason})` : item.title,
        ),
        blurb: shortSummary(item.body.replace(/\s+/g, " "), 220),
        priority: item.priority,
      }),
    );
  }
  if (laterCards.length > 0) {
    parts.push(
      `${section("Later / in flight")}\n\n${spacedCards(...laterCards)}`,
    );
  }

  log.info("briefing", "Sending morning briefing", {
    doNow: doNowCount,
    ready: ready.length,
    later: laterCount,
    cursorMonthUsd: spend.cursorMonthUsd,
    typesafeMonthUsd: spend.typesafeMonthUsd,
  });

  await notifier.notify({
    title: "Morning briefing",
    body: blocks(...parts),
    bodyIsHtml: true,
  });

  await saveLastBrief({
    sentAt: new Date().toISOString(),
    items: briefItems,
  });
  await markDigestsDelivered(digests.map((d) => d.id));
}
