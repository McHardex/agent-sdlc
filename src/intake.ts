import "dotenv/config";
import { inngest } from "./client.ts";
import type { MemoryPort, Ticket, TrackerPort } from "./ports.ts";
import { memory as defaultMemory } from "./memory.ts";
import { latestByTicketId } from "./jobState.ts";
import { loadPlugs } from "./plugs.ts";

/**
 * Tickets already claimed, waiting on a human, or finished with a PR
 * must not be re-emitted by the poller (worker dedupe is a second line of defense).
 */
const BLOCKING_STATUSES = new Set([
  "running",
  "queued",
  "pr_opened",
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
  tracker = loadPlugs().tracker,
  memory = defaultMemory,
  send = (events: Parameters<typeof inngest.send>[0]) => inngest.send(events),
}: {
  tracker?: TrackerPort;
  memory?: MemoryPort;
  send?: (events: Parameters<typeof inngest.send>[0]) => Promise<unknown>;
} = {}) {
  const tickets = await tracker.listAssigned();
  const jobs = await memory.listJobs();
  const latest = latestByTicketId(jobs);

  const fresh = tickets.filter((ticket) => {
    const status = latest.get(ticket.id)?.status;
    return !(status && BLOCKING_STATUSES.has(status));
  });

  const skippedTickets = tickets
    .filter((ticket) => !fresh.some((f) => f.id === ticket.id))
    .map((ticket) => ({
      ...summarizeTicket(ticket),
      reason: latest.get(ticket.id)?.status ?? "unknown",
    }));

  const picked = fresh.map(summarizeTicket);

  if (fresh.length === 0) {
    return {
      picked,
      skipped: skippedTickets,
      eventIds: [] as string[],
      count: 0,
      skippedCount: skippedTickets.length,
    };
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

  return {
    picked,
    skipped: skippedTickets,
    eventIds,
    count: events.length,
    skippedCount: skippedTickets.length,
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
