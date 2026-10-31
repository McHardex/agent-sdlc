import "dotenv/config";
import { inngest } from "./client.ts";
import type { MemoryPort, Ticket, TrackerPort } from "./ports.ts";
import { memory as defaultMemory } from "./memory.ts";
import { latestByTicketId } from "./jobState.ts";
import { loadPlugs } from "./plugs.ts";
import { isAcceptingWork } from "./workspace.ts";
import { log } from "./log.ts";
import { ageMs, clearStaleJobs, isStaleJob } from "./staleJobs.ts";

/**
 * Tickets already claimed, waiting on a human, or finished with a PR
 * must not be re-emitted by the poller (worker dedupe is a second line of defense).
 * `abandoned` / `paused_budget` are intentionally absent — they do not block.
 */
const BLOCKING_STATUSES = new Set([
  "running",
  "queued",
  "pr_opened",
  "pr_closed",
  "needs_you",
]);

function summarizeTicket(ticket: Ticket) {
  return {
    id: ticket.id,
    title: ticket.title,
    repoUrl: ticket.repoUrl,
    ...(ticket.url ? { url: ticket.url } : {}),
    ...(ticket.designFileKey
      ? { designFileKey: ticket.designFileKey }
      : {}),
  };
}

/**
 * Poll TrackerPort and send only fresh tickets as `worker/ticket.received`.
 * Used by the intake cron and by `npx tsx src/intake.ts`.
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
    log.info("intake", "Skipping — workspace not running");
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

  const resolvedTracker = tracker ?? (await loadPlugs()).tracker;
  log.info("intake", "Looking for new tickets");
  // Free stuck running/queued before deciding what to skip — otherwise we stay stuck forever.
  const staleCleared = await clearStaleJobs({ memory });

  const tickets = await resolvedTracker.listAssigned();
  const jobs = await memory.listJobs();
  const latest = latestByTicketId(jobs);

  const fresh = tickets.filter((ticket) => {
    const prior = latest.get(ticket.id);
    if (!prior || !BLOCKING_STATUSES.has(prior.status)) return true;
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
      log.info("intake", "Skipping — already working on it", {
        ticket: skip.id,
        ageMinutes: skip.ageMinutes,
      });
    } else if (skip.reason === "queued") {
      log.info("intake", "Skipping — waiting in line", { ticket: skip.id });
    } else if (skip.reason === "pr_opened") {
      log.debug("intake", "Skipping — already has a pull request", {
        ticket: skip.id,
      });
    } else if (skip.reason === "needs_you") {
      log.debug("intake", "Skipping — waiting on your decision", {
        ticket: skip.id,
      });
    } else {
      log.debug("intake", "Skipping", { ticket: skip.id, reason: skip.reason });
    }
  }

  log.info("intake", "Ticket check finished", {
    open: tickets.length,
    sending: fresh.length,
    skipped: skippedTickets.length,
    clearedStuck: staleCleared.length,
  });

  if (fresh.length === 0) {
    log.info(
      "intake",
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
    };
  }

  for (const ticket of picked) {
    log.info("intake", "Sending to the worker", {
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
      ...(ticket.designFileKey
        ? { designFileKey: ticket.designFileKey }
        : {}),
      ...(ticket.designNodeId ? { designNodeId: ticket.designNodeId } : {}),
    },
  }));

  const sendResult = (await send(events)) as { ids?: string[] };
  const eventIds = sendResult.ids ?? [];

  log.info("intake", "Sent tickets to the worker", {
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
  };
}

function printIntakeResult(
  result: Awaited<ReturnType<typeof pollAndSendTickets>>,
) {
  console.log(`\nFound ${result.picked.length + result.skippedCount} ticket(s) from tracker.`);

  if (result.picked.length > 0) {
    console.log("\nSending to worker:");
    for (const ticket of result.picked) {
      console.log(`  • ${ticket.id} — ${ticket.title}`);
      if (ticket.url) console.log(`    ticket: ${ticket.url}`);
      console.log(`    repo: ${ticket.repoUrl}`);
      if (ticket.designFileKey) {
        console.log(`    design: ${ticket.designFileKey}`);
      }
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
  printIntakeResult(await pollAndSendTickets());
}

const isDirectRun = process.argv[1]?.endsWith("intake.ts");
if (isDirectRun) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
