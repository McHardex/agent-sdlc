import type { JobRecord, MemoryPort, NotifierPort } from "./ports.ts";
import { getMonthSpendUsd, getTodaySpendUsd } from "./budget.ts";
import {
  listPendingDigests,
  markDigestsDelivered,
} from "./digest.ts";
import { isStaleJob, latestByTicketId } from "./jobState.ts";
import { log } from "./log.ts";

function isOurPullRequest(detail: string): boolean {
  if (/github\.com\/example\//i.test(detail)) return false;
  return /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/i.test(detail);
}

function ticketLabel(job: JobRecord): string {
  return job.ticketId ?? job.eventId;
}

/** Real tracker tickets (GH-18, PROJ-12) — skip local demo ids like BUSY-1793…. */
function isRealTicket(job: JobRecord): boolean {
  const id = job.ticketId ?? "";
  return /^(GH-\d{1,5}|[A-Z][A-Z0-9]{1,9}-\d{1,5})$/.test(id);
}

/** One short morning digest: what needs you, what’s ready, spend so far. */
export async function sendMorningBriefing({
  memory,
  notifier,
}: {
  memory: MemoryPort;
  notifier: NotifierPort;
}): Promise<void> {
  const jobs = await memory.listJobs();
  const latest = [...latestByTicketId(jobs).values()].filter(isRealTicket);

  const ready = latest.filter(
    (job) => job.status === "pr_opened" && isOurPullRequest(job.detail),
  );
  const needsYou = latest.filter((job) => job.status === "needs_you");
  const paused = latest.filter((job) => job.status === "paused_budget");
  const queued = latest.filter(
    (job) => job.status === "queued" && !isStaleJob(job),
  );
  const running = latest.filter(
    (job) => job.status === "running" && !isStaleJob(job),
  );

  const daySpendUsd = await getTodaySpendUsd();
  const monthSpendUsd = await getMonthSpendUsd();
  const digests = await listPendingDigests();

  const lines = [
    "Here’s where things stand:",
    "",
    `Working now: ${running.length}`,
    `Waiting in line: ${queued.length}`,
    `Ready for your review: ${ready.length}`,
    `Needs your decision: ${needsYou.length}`,
    `Paused for budget: ${paused.length}`,
    `Held for digest: ${digests.length}`,
    `Spend today: $${daySpendUsd.toFixed(2)} · this month: $${monthSpendUsd.toFixed(2)}`,
  ];

  if (ready.length > 0) {
    lines.push("", "Pull requests ready:");
    for (const job of ready) {
      lines.push(`- ${ticketLabel(job)} — ${job.detail}`);
    }
  }

  if (queued.length > 0) {
    lines.push("", "Waiting in line:");
    for (const job of queued) {
      lines.push(`- ${ticketLabel(job)}`);
    }
  }

  if (running.length > 0) {
    lines.push("", "Working now:");
    for (const job of running) {
      lines.push(`- ${ticketLabel(job)}`);
    }
  }

  if (needsYou.length > 0) {
    lines.push("", "Needs your decision:");
    for (const job of needsYou) {
      lines.push(`- ${ticketLabel(job)} — ${job.detail.slice(0, 120)}`);
    }
  }

  if (paused.length > 0) {
    lines.push("", "Paused for budget:");
    for (const job of paused) {
      lines.push(`- ${ticketLabel(job)} — ${job.detail}`);
    }
  }

  if (digests.length > 0) {
    lines.push("", "Held since last briefing:");
    for (const item of digests) {
      const why = item.reason ? ` — ${item.reason}` : "";
      lines.push(`- [${item.outcome}] ${item.title}${why}`);
      const preview = item.body.replace(/\s+/g, " ").slice(0, 160);
      if (preview) lines.push(`  ${preview}`);
    }
  }

  log.info("briefing", "Sending morning briefing", {
    ready: ready.length,
    needsYou: needsYou.length,
    running: running.length,
    queued: queued.length,
    digests: digests.length,
    daySpendUsd,
    monthSpendUsd,
  });

  await notifier.notify({
    title: "Morning briefing",
    body: lines.join("\n"),
  });

  await markDigestsDelivered(digests.map((d) => d.id));
}
