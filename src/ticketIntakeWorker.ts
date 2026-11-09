import { inngest } from "./client.ts";
import { pollAndSendTickets } from "./ticketIntake.ts";
import { isAcceptingWork } from "./workspace.ts";
import { log } from "./log.ts";

/**
 * Slow safety-net ticket discovery (on-demand intake is primary via chat / Operator).
 * Cron every 4 hours.
 */
export const ticketIntakeWorker = inngest.createFunction(
  {
    id: "ticket-intake",
    triggers: [{ cron: "0 */4 * * *" }],
  },
  async ({ step }) => {
    const accepting = await step.run("check-run-state", async () =>
      isAcceptingWork(),
    );
    if (!accepting) {
      log.info("ticket-intake", "Skipping poll — workspace not running");
      return { mode: "stopped", skippedNotRunning: true };
    }

    log.info("ticket-intake", "4h safety ticket poll starting");

    const tickets = await step.run("poll-tracker", async () =>
      pollAndSendTickets(),
    );
    log.info("ticket-intake", "4h safety ticket poll finished", {
      newTickets: tickets.count,
      skippedTickets: tickets.skippedCount,
    });
    return { mode: "on-demand+4h-safety", tickets };
  },
);
