/**
 * Poll MeetingPort, extract action items, send fresh ones as worker/ticket.received.
 */
import "dotenv/config";
import { inngest } from "./client.ts";
import type { MemoryPort, MeetingPort } from "./ports.ts";
import { memory as defaultMemory } from "./memory.ts";
import { meeting as defaultMeeting } from "./meeting.ts";
import { latestByTicketId } from "./jobState.ts";
import { meetingsToTickets } from "./meetingExtract.ts";

const BLOCKING_STATUSES = new Set([
  "running",
  "queued",
  "pr_opened",
  "needs_you",
]);

export async function pollAndSendMeetingTickets({
  meeting = defaultMeeting,
  memory = defaultMemory,
  send = (events: Parameters<typeof inngest.send>[0]) => inngest.send(events),
}: {
  meeting?: MeetingPort;
  memory?: MemoryPort;
  send?: (events: Parameters<typeof inngest.send>[0]) => Promise<unknown>;
} = {}) {
  const notes = await meeting.listRecent();
  const tickets = meetingsToTickets({ notes });
  const latest = latestByTicketId(await memory.listJobs());

  const fresh = tickets.filter((ticket) => {
    const status = latest.get(ticket.id)?.status;
    return !(status && BLOCKING_STATUSES.has(status));
  });

  const skipped = tickets
    .filter((ticket) => !fresh.some((f) => f.id === ticket.id))
    .map((ticket) => ({
      id: ticket.id,
      title: ticket.title,
      reason: latest.get(ticket.id)?.status ?? "unknown",
    }));

  const picked = fresh.map((ticket) => ({
    id: ticket.id,
    title: ticket.title,
    repoUrl: ticket.repoUrl,
  }));

  if (fresh.length === 0) {
    return {
      meetings: notes.map((n) => ({ id: n.id, title: n.title })),
      picked,
      skipped,
      eventIds: [] as string[],
      count: 0,
    };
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

  return {
    meetings: notes.map((n) => ({ id: n.id, title: n.title })),
    picked,
    skipped,
    eventIds: sendResult.ids ?? [],
    count: events.length,
  };
}

function printResult(
  result: Awaited<ReturnType<typeof pollAndSendMeetingTickets>>,
) {
  console.log(`\nMeetings scanned: ${result.meetings.length}`);
  for (const m of result.meetings) {
    console.log(`  • ${m.id} — ${m.title}`);
  }

  if (result.picked.length > 0) {
    console.log("\nAction items → worker:");
    for (const t of result.picked) {
      console.log(`  • ${t.id} — ${t.title}`);
      console.log(`    repo: ${t.repoUrl}`);
    }
  } else {
    console.log("\nNo new action items to send.");
  }

  if (result.skipped.length > 0) {
    console.log("\nSkipped:");
    for (const t of result.skipped) {
      console.log(`  • ${t.id} — ${t.title} (${t.reason})`);
    }
  }

  if (result.eventIds.length > 0) {
    console.log("\nEvent ids:", result.eventIds.join(", "));
  }
  console.log("");
}

async function main() {
  printResult(await pollAndSendMeetingTickets());
}

const isDirectRun = process.argv[1]?.endsWith("meetingIntake.ts");
if (isDirectRun) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
