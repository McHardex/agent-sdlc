/**
 * Inngest functions for tickets and PR review follow-ups.
 * Judge classifies and decides pings (required — no rules fallback).
 */
import { inngest } from "./client.ts";
import { runJob } from "./runJob.ts";
import { processReview } from "./processReview.ts";
import { memory } from "./memory.ts";
import {
  DAILY_CAP_USD,
  MONTHLY_CAP_USD,
  getMonthSpendUsd,
  getTodaySpendUsd,
} from "./budget.ts";
import { loadPlugs } from "./plugs.ts";
import { resolveCloudAgentCoder } from "./resolveCloudAgentCoder.ts";
import { isAcceptingWork } from "./workspace.ts";
import { log } from "./log.ts";

/**
 * Run one ticket through coding (Cloud Agent Coder + gates).
 * Concurrent Inngest runs capped at plan limit (free/hobby = 5).
 * Memory slot lease (maxCloudAgentSeats) is still the real attention ceiling
 * (default 3, GUI 1–10).
 * Inngest id: `{area}-{action}` kebab-case — renaming requires Cloud re-sync.
 */
export const ticketWorker = inngest.createFunction(
  {
    id: "ticket-run",
    retries: 2,
    concurrency: 5,
    triggers: [{ event: "worker/ticket.received" }],
  },
  async ({ event, step }) => {
    const accepting = await step.run("check-run-state", async () =>
      isAcceptingWork(),
    );
    if (!accepting) {
      log.info("ticket-run", "Skipping — workspace not running", {
        ticket: event.data.ticketId ?? null,
      });
      return { status: "skipped_not_running" };
    }

    const result = await step.run("run-checklist", async () => {
      const plugs = await loadPlugs();
      const coder = await resolveCloudAgentCoder();
      log.info("ticket-run", "Picked up a ticket", {
        ticket: event.data.ticketId ?? null,
        preview: String(event.data.text ?? "").slice(0, 80),
      });
      return runJob({
        eventId: event.id,
        text: event.data.text,
        repoUrl: event.data.repoUrl,
        dailySpendUsd: await getTodaySpendUsd(),
        dailyCapUsd: DAILY_CAP_USD,
        monthlySpendUsd: await getMonthSpendUsd(),
        monthlyCapUsd: MONTHLY_CAP_USD,
        judge: plugs.judge,
        coder,
        ci: plugs.ci,
        memory,
        notifier: plugs.notifier,
        ticketId: event.data.ticketId,
      });
    });

    return result;
  },
);

/** PR review / conflict follow-ups after a PR exists. */
export const reviewWorker = inngest.createFunction(
  {
    id: "pr-review",
    retries: 2,
    triggers: [{ event: "worker/review.received" }],
  },
  async ({ event, step }) => {
    const accepting = await step.run("check-run-state", async () =>
      isAcceptingWork(),
    );
    if (!accepting) {
      log.info("pr-review", "Skipping — workspace not running", {
        prUrl: event.data.prUrl ?? null,
      });
      return { status: "skipped_not_running" };
    }

    return step.run("process-review", async () => {
      const plugs = await loadPlugs();
      const coder = await resolveCloudAgentCoder();
      return processReview({
        comment: String(event.data.comment ?? ""),
        commentId: String(event.data.commentId ?? ""),
        prUrl: event.data.prUrl as string | undefined,
        repoUrl: String(event.data.repoUrl ?? ""),
        branch: String(event.data.branch ?? ""),
        agentId: event.data.agentId as string | undefined,
        commenterUser: event.data.commenterUser as string | undefined,
        judge: plugs.judge,
        coder,
        memory,
        notifier: plugs.notifier,
      });
    });
  },
);
