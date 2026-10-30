/**
 * Hermetic proof: meeting notes → action tickets; already-done items skipped.
 */
import { extractActionLines, meetingsToTickets } from "./meetingExtract.ts";
import { pollAndSendMeetingTickets } from "./meetingIntake.ts";
import type { JobRecord, MeetingPort, MemoryPort } from "./ports.ts";

const body = [
  "Chatter.",
  "Action: Change the homepage title to Hello from meeting",
  "- [ ] Add a README note from the meeting",
  "- [x] Already done item should not extract",
].join("\n");

const lines = extractActionLines(body);
console.log("actions", lines);

const tickets = meetingsToTickets({
  notes: [
    {
      id: "MEET-1",
      title: "Sandbox standup",
      heldAt: "2026-10-30T09:00:00.000Z",
      body,
    },
  ],
});
console.log(
  "tickets",
  tickets.map((t) => t.id),
);

const jobs: JobRecord[] = [
  {
    eventId: "old",
    status: "pr_opened",
    detail: "https://example/pull/1",
    createdAt: "2026-10-30T10:00:00.000Z",
    ticketId: "MEET-1-A1",
  },
];

const meeting: MeetingPort = {
  async listRecent() {
    return [
      {
        id: "MEET-1",
        title: "Sandbox standup",
        heldAt: "2026-10-30T09:00:00.000Z",
        body,
      },
    ];
  },
};

const memory: MemoryPort = {
  async saveJob(job) {
    jobs.push(job);
  },
  async listJobs() {
    return jobs;
  },
};

const sent: unknown[] = [];
const result = await pollAndSendMeetingTickets({
  meeting,
  memory,
  send: async (events) => {
    sent.push(events);
    return { ids: ["meet-evt-1"] };
  },
});

console.log("poll", result);

const ok =
  lines.length === 2 &&
  tickets[0]?.id === "MEET-1-A1" &&
  tickets[1]?.id === "MEET-1-A2" &&
  result.count === 1 &&
  result.picked[0]?.id === "MEET-1-A2" &&
  result.skipped[0]?.id === "MEET-1-A1" &&
  sent.length === 1;

if (!ok) {
  console.error("FAIL");
  process.exit(1);
}
console.log("PASS");
