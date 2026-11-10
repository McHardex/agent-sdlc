import "dotenv/config";
import { inngest } from "./client.ts";
import type { MemoryPort, Ticket, TrackerPort } from "./ports.ts";
import { compactMemory, memory as defaultMemory } from "./memory.ts";
import { BLOCKING_JOB_STATUSES, latestByTicketId } from "./jobState.ts";
import { loadPlugs } from "./plugs.ts";
import { reconcilePullRequests } from "./reconcilePrs.ts";
import { isAcceptingWork } from "./workspace.ts";
import { log } from "./log.ts";
import { ageMs, clearStaleJobs, isStaleJob } from "./staleJobs.ts";
import {
  DAILY_CAP_USD,
  getTodaySpendUsd,
  isDailyBudgetWaived,
} from "./budget.ts";

function summarizeTicket(ticket: Ticket) {
  return {
    id: ticket.id,
    title: ticket.title,
    repoUrl: ticket.repoUrl,
    ...(ticket.url ? { url: ticket.url } : {}),
  };
}

/**
 * Ticket Intake — pulls new labeled tickets into the worker so coding can start.
 * Poll TrackerPort and send only fresh tickets as `worker/ticket.received`.
 * Used by the Ticket Intake cron and by `npx tsx src/ticketIntake.ts`.
 */
export async function pollAndSendTickets({
  tracker,
  memory = defaultMemory,
  send = (events: Parameters<typeof inngest.send>[0]) => inngest.send(events),
}: {
  tracker?: TrackerPort;
  memory?: MemoryPort;
  send?: (events: Parameters<typeof inngest.send>[0]) => Promise<unknown>;
} = {}) {
  if (!(await isAcceptingWork())) {
    log.info("ticket-intake", "Skipping — workspace not running");
    return {
      picked: [] as ReturnType<typeof summarizeTicket>[],
      skipped: [] as Array<ReturnType<typeof summarizeTicket> & {
        reason: string;
        ageMinutes: number;
      }>,
      eventIds: [] as string[],
      count: 0,
      skippedCount: 0,
      staleCleared: 0,
      skippedNotRunning: true as const,
    };
  }

  const plugs = tracker ? null : await loadPlugs();
  const resolvedTracker = tracker ?? plugs!.tracker;
  log.info("ticket-intake", "Looking for new tickets");
  // Free stuck claims + Judge-assisted PR reconcile before skip decisions.
  const staleCleared = await clearStaleJobs({ memory });
  const judge = plugs?.judge ?? (await loadPlugs()).judge;
  const prSync = await reconcilePullRequests({
    memory, judge,
    notifier: plugs?.notifier,
  });
  // Stacked PRs: safety net if in-process CI wait was interrupted (restart, timeout).
  // Primary promote path is runJob waitForCiObservation — not this poll.
  if (plugs?.notifier && plugs.ci) {
    const { resolveCloudAgentCoder } = await import("./resolveCloudAgentCoder.ts");
    const { syncStackedPrsAfterReconcile } = await import("./promoteStackedPrs.ts");
    await syncStackedPrsAfterReconcile({
      closedPrUrls: prSync.closed.map((j) => j.detail).filter((d) =>
        /^https:\/\/github\.com\//i.test(d)
      ), judge,
      coder: await resolveCloudAgentCoder(),
      ci: plugs.ci,
      memory,
      notifier: plugs.notifier,
    });
  }
  await compactMemory(memory);

  const tickets = await resolvedTracker.listAssigned();
  const jobs = await memory.listJobs();
  const latest = latestByTicketId(jobs);
  const dailySpend = await getTodaySpendUsd().catch(() => 0);
  const waived = await isDailyBudgetWaived().catch(() => false);
  const overDailyCap = dailySpend >= DAILY_CAP_USD && !waived;

  const fresh = tickets.filter((ticket) => {
    const prior = latest.get(ticket.id);
    if (prior?.status === "paused_budget" && overDailyCap) return false;
    if (!prior || !BLOCKING_JOB_STATUSES.has(prior.status)) return true;
    // Defense in depth: if sweep somehow missed, still do not treat stale as blocking.
    if (isStaleJob(prior)) return true;
    return false;
  });

  const skippedTickets = tickets
    .filter((ticket) => !fresh.some((f) => f.id === ticket.id))
    .map((ticket) => {
      const prior = latest.get(ticket.id);
      return {
        ...summarizeTicket(ticket),
        reason: prior?.status ?? "unknown",
        ageMinutes: prior ? Math.round(ageMs(prior) / 60_000) : 0,
      };
    });

  const picked = fresh.map(summarizeTicket);

  for (const skip of skippedTickets) {
    if (skip.reason === "running") {
      log.info("ticket-intake", "Skipping — already working on it", {
        ticket: skip.id,
        ageMinutes: skip.ageMinutes,
      });
    } else if (skip.reason === "queued") {
      log.info("ticket-intake", "Skipping — waiting in line", { ticket: skip.id });
    } else if (skip.reason === "pr_opened") {
      log.debug("ticket-intake", "Skipping — already has a pull request", {
        ticket: skip.id,
      });
    } else if (skip.reason === "needs_you") {
      log.debug("ticket-intake", "Skipping — waiting on your decision", {
        ticket: skip.id,
      });
    } else {
      log.debug("ticket-intake", "Skipping", { ticket: skip.id, reason: skip.reason });
    }
  }

  log.info("ticket-intake", "Ticket check finished", {
    open: tickets.length,
    sending: fresh.length,
    skipped: skippedTickets.length,
    clearedStuck: staleCleared.length,
    prsClosed: prSync.closed.length,
    prsPaused: prSync.paused.length,
  });

  if (fresh.length === 0) {
    log.info(
      "ticket-intake",
      tickets.length === 0
        ? "No open tickets right now"
        : "Nothing new to start",
    );
    return {
      picked,
      skipped: skippedTickets,
      eventIds: [] as string[],
      count: 0,
      skippedCount: skippedTickets.length,
      staleCleared: staleCleared.length,
      prSync,
    };
  }

  for (const ticket of picked) {
    log.info("ticket-intake", "Sending to the worker", {
      ticket: ticket.id,
      title: ticket.title,
      ...(ticket.url ? { url: ticket.url } : {}),
    });
  }

  const events = fresh.map((ticket) => ({
    name: "worker/ticket.received" as const,
    data: {
      text: `${ticket.id}: ${ticket.body}`,
      repoUrl: ticket.repoUrl,
      ticketId: ticket.id,
    },
  }));

  const sendResult = (await send(events)) as { ids?: string[] };
  const eventIds = sendResult.ids ?? [];

  log.info("ticket-intake", "Sent tickets to the worker", {
    count: events.length,
    eventIds,
  });

  return {
    picked,
    skipped: skippedTickets,
    eventIds,
    count: events.length,
    skippedCount: skippedTickets.length,
    staleCleared: staleCleared.length,
    prSync,
  };
}

function printTicketIntakeResult(
  result: Awaited<ReturnType<typeof pollAndSendTickets>>,
) {
  console.log(`\nFound ${result.picked.length + result.skippedCount} ticket(s) from tracker.`);

  if (result.picked.length > 0) {
    console.log("\nSending to worker:");
    for (const ticket of result.picked) {
      console.log(`  • ${ticket.id} — ${ticket.title}`);
      if (ticket.url) console.log(`    ticket: ${ticket.url}`);
      console.log(`    repo: ${ticket.repoUrl}`);
    }
  } else {
    console.log("\nNothing new to send.");
  }

  if (result.skipped.length > 0) {
    console.log("\nSkipped (already in progress or done):");
    for (const ticket of result.skipped) {
      console.log(`  • ${ticket.id} — ${ticket.title} (${ticket.reason})`);
    }
  }

  if (result.eventIds.length > 0) {
    console.log("\nEvent ids:", result.eventIds.join(", "));
  }
  console.log("");
}

async function main() {
  printTicketIntakeResult(await pollAndSendTickets());
}

const isDirectRun = process.argv[1]?.endsWith("ticketIntake.ts");
if (isDirectRun) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
