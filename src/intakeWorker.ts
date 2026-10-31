import { inngest } from "./client.ts";
import { pollAndSendTickets } from "./intake.ts";
import { pollAndSendReviews } from "./reviewIntake.ts";
import { clearStaleJobs } from "./staleJobs.ts";
import { memory } from "./memory.ts";
import { log } from "./log.ts";
// UC2 meeting intake frozen until UC1 is confirmed solid.
// import { pollAndSendMeetingTickets } from "./meetingIntake.ts";

function webhooksEnabled(): boolean {
  return Boolean(process.env.GITHUB_WEBHOOK_SECRET?.trim());
}

export const intakeWorker = inngest.createFunction(
  {
    id: "intake-poller",
    triggers: [{ cron: "*/15 * * * *" }],
  },
  async ({ step }) => {
    // Always free stuck claims first.
    const staleCleared = await step.run("clear-stale", async () =>
      clearStaleJobs({ memory }),
    );

    // Webhooks are primary when configured; cron still polls as a safety net
    // (missed deliveries, Inngest down during the webhook, GitHub giving up).
    // Intake + worker dedupe keep this from double-coding the same ticket.
    const mode = webhooksEnabled() ? "webhooks+poll-backup" : "polling";
    log.info(
      "intake-cron",
      webhooksEnabled()
        ? "Scheduled backup poll starting (webhooks primary)"
        : "Scheduled poll starting",
    );

    const tickets = await step.run("poll-tracker", async () =>
      pollAndSendTickets(),
    );
    const reviews = await step.run("poll-reviews", async () =>
      pollAndSendReviews(),
    );
    log.info("intake-cron", "Scheduled poll finished", {
      mode,
      newTickets: tickets.count,
      skippedTickets: tickets.skippedCount,
      clearedStuck: tickets.staleCleared ?? staleCleared.length,
      newReviews: reviews.count,
      openPullRequests: reviews.openPrs,
    });
    return { mode, tickets, reviews };
  },
);
