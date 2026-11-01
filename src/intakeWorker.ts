import { inngest } from "./client.ts";
import { pollAndSendTickets } from "./intake.ts";
import { pollAndSendReviews } from "./reviewIntake.ts";
import { clearStaleJobs } from "./staleJobs.ts";
import { compactMemory, memory } from "./memory.ts";
import { loadPlugs } from "./plugs.ts";
import { reconcilePullRequests } from "./reconcilePrs.ts";
import { getEffectiveSettings, isAcceptingWork } from "./workspace.ts";
import { log } from "./log.ts";
// UC2 meeting intake frozen until UC1 is confirmed solid.
// import { pollAndSendMeetingTickets } from "./meetingIntake.ts";

async function webhooksEnabled(): Promise<boolean> {
  const settings = await getEffectiveSettings();
  return Boolean(settings.githubWebhookSecret);
}

export const intakeWorker = inngest.createFunction(
  {
    id: "intake-poller",
    triggers: [{ cron: "*/15 * * * *" }],
  },
  async ({ step }) => {
    // Always free stuck claims + invalidate merged/closed PRs first.
    const staleCleared = await step.run("clear-stale", async () =>
      clearStaleJobs({ memory }),
    );
    const prSync = await step.run("reconcile-prs", async () => {
      const plugs = await loadPlugs();
      return reconcilePullRequests({
        memory,
        jev: plugs.jev,
        notifier: plugs.notifier,
      });
    });
    await step.run("compact-memory", async () => compactMemory(memory));

    const accepting = await step.run("check-run-state", async () =>
      isAcceptingWork(),
    );
    if (!accepting) {
      log.info("intake-cron", "Skipping poll — workspace not running");
      return {
        mode: "stopped",
        skippedNotRunning: true,
        staleCleared,
        prSync,
      };
    }

    // Webhooks are primary when configured; cron still polls as a safety net
    // (missed deliveries, Inngest down during the webhook, GitHub giving up).
    // Intake + worker dedupe keep this from double-coding the same ticket.
    const hooksOn = await webhooksEnabled();
    const mode = hooksOn ? "webhooks+poll-backup" : "polling";
    log.info(
      "intake-cron",
      hooksOn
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
