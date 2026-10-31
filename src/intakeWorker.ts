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
    // Always free stuck claims, even when GitHub webhooks own intake.
    const staleCleared = await step.run("clear-stale", async () =>
      clearStaleJobs({ memory }),
    );

    if (webhooksEnabled()) {
      log.info(
        "intake-cron",
        "GitHub webhooks are on — skipping poll (cleared stuck jobs only)",
        { clearedStuck: staleCleared.length },
      );
      return {
        mode: "webhooks",
        staleCleared: staleCleared.length,
        tickets: { count: 0, skippedCount: 0 },
        reviews: { count: 0, openPrs: 0 },
      };
    }

    log.info("intake-cron", "Scheduled poll starting (webhooks unset)");
    const tickets = await step.run("poll-tracker", async () =>
      pollAndSendTickets(),
    );
    const reviews = await step.run("poll-reviews", async () =>
      pollAndSendReviews(),
    );
    log.info("intake-cron", "Scheduled poll finished", {
      newTickets: tickets.count,
      skippedTickets: tickets.skippedCount,
      clearedStuck: tickets.staleCleared ?? staleCleared.length,
      newReviews: reviews.count,
      openPullRequests: reviews.openPrs,
    });
    return { mode: "polling", tickets, reviews };
  },
);
