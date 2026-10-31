import { inngest } from "./client.ts";
import { pollAndSendTickets } from "./intake.ts";
import { pollAndSendReviews } from "./reviewIntake.ts";
import { log } from "./log.ts";
// UC2 meeting intake frozen until UC1 is confirmed solid.
// import { pollAndSendMeetingTickets } from "./meetingIntake.ts";

export const intakeWorker = inngest.createFunction(
  {
    id: "intake-poller",
    triggers: [{ cron: "*/15 * * * *" }],
  },
  async ({ step }) => {
    log.info("intake-cron", "Scheduled check starting");
    const tickets = await step.run("poll-tracker", async () =>
      pollAndSendTickets(),
    );
    const reviews = await step.run("poll-reviews", async () =>
      pollAndSendReviews(),
    );
    log.info("intake-cron", "Scheduled check finished", {
      newTickets: tickets.count,
      skippedTickets: tickets.skippedCount,
      clearedStuck: tickets.staleCleared ?? 0,
      newReviews: reviews.count,
      openPullRequests: reviews.openPrs,
    });
    return { tickets, reviews };
  },
);
