import { inngest } from "./client.ts";
import { pollAndSendTickets } from "./intake.ts";
import { pollAndSendReviews } from "./reviewIntake.ts";
// UC2 meeting intake frozen until UC1 is confirmed solid.
// import { pollAndSendMeetingTickets } from "./meetingIntake.ts";

export const intakeWorker = inngest.createFunction(
  {
    id: "intake-poller",
    triggers: [{ cron: "*/15 * * * *" }],
  },
  async ({ step }) => {
    const tickets = await step.run("poll-tracker", async () =>
      pollAndSendTickets(),
    );
    const reviews = await step.run("poll-reviews", async () =>
      pollAndSendReviews(),
    );
    return { tickets, reviews };
  },
);
