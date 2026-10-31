/**
 * Inngest functions for tickets and PR review follow-ups.
 * Jev (real via gateway when keyed, else rules stand-in) classifies and decides pings.
 */
import { inngest } from "./client.ts";
import { runJob } from "./runJob.ts";
import { memory } from "./memory.ts";
import {
  DAILY_CAP_USD,
  MONTHLY_CAP_USD,
  getMonthSpendUsd,
  getTodaySpendUsd,
} from "./budget.ts";
import { loadPlugs } from "./plugs.ts";
import { resolveCoder } from "./resolveCoder.ts";
import { findJobByPrUrl } from "./jobState.ts";
import { getPullRequestMergeState } from "./githubPrMerge.ts";
import { log } from "./log.ts";

const plugs = loadPlugs();
const { notifier, jev } = plugs;
const coder = resolveCoder();

/** One coding job at a time — matches the $100/mo / unknown unit-cost guard. */
export const ticketWorker = inngest.createFunction(
  {
    id: "ticket-worker",
    retries: 2,
    concurrency: 1,
    triggers: [{ event: "worker/ticket.received" }],
  },
  async ({ event, step }) => {
    const result = await step.run("run-checklist", async () => {
      log.info("ticket-worker", "Picked up a ticket", {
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
        classifier: jev,
        jev,
        coder,
        ci: plugs.ci,
        design: plugs.design,
        memory,
        notifier,
        ticketId: event.data.ticketId,
        designFileKey: event.data.designFileKey,
        designNodeId: event.data.designNodeId,
      });
    });

    return result;
  },
);

export const reviewWorker = inngest.createFunction(
  {
    id: "review-worker",
    retries: 2,
    triggers: [{ event: "worker/review.received" }],
  },
  async ({ event, step }) => {
    const commentId = String(event.data.commentId ?? "");
    const isConflict = commentId.startsWith("conflict:");
    log.info(
      "review-worker",
      isConflict
        ? "Got a merge-conflict follow-up"
        : "Got a review comment",
      {
        prUrl: event.data.prUrl ?? null,
        commentId: commentId || null,
        preview: String(event.data.comment ?? "").slice(0, 100),
      },
    );

    const decision = await step.run("classify-review", async () => {
      return jev.classify({ text: event.data.comment });
    });
    log.info("review-worker", "Read the review", {
      kind: isConflict ? "conflict" : "comment",
      decision:
        decision.label === "ready_to_code"
          ? "can fix it"
          : decision.label === "needs_you"
            ? "needs your decision"
            : "noise",
    });

    if (decision.label === "needs_you") {
      await step.run("ask-human", async () => {
        const action = await jev.shouldNotify({ outcome: "needs_you" });
        log.info("review-worker", "Needs your decision", { willPing: action });
        if (action === "now") {
          await notifier.notify({
            title: "I need a decision from you",
            body: `Review needs input: ${event.data.comment}`,
          });
        }
      });
      return { status: "needs_you", decision };
    }

    if (decision.label !== "ready_to_code") {
      log.info("review-worker", "Ignoring noise");
      await jev.shouldNotify({ outcome: "ignored_noise" });
      return { status: "ignored_noise", decision };
    }

    return step.run("follow-up", async () => {
      const prUrl = event.data.prUrl as string | undefined;
      if (prUrl) {
        const merge = await getPullRequestMergeState({ prUrl });
        if (!merge || merge.state !== "open") {
          log.warn(
            "review-worker",
            "Skipping follow-up — pull request is not open",
            {
              prUrl,
              state: merge?.state ?? "missing",
            },
          );
          return { status: "skipped_closed_pr", prUrl };
        }
      }

      const fromEvent = event.data.agentId as string | undefined;
      const fromMemory = prUrl
        ? findJobByPrUrl({ jobs: await memory.listJobs(), prUrl })?.agentId
        : undefined;
      const agentId = fromEvent || fromMemory;
      log.info(
        "review-worker",
        isConflict
          ? "Asking the coder to resolve merge conflicts"
          : "Asking the coder to address the review",
        {
          prUrl: prUrl ?? null,
          hasAgent: Boolean(agentId),
          kind: isConflict ? "conflict" : "comment",
        },
      );

      const result = await coder.followUp({
        repoUrl: event.data.repoUrl,
        branch: event.data.branch,
        comment: event.data.comment,
        ...(agentId ? { agentId } : {}),
        ...(prUrl ? { prUrl } : {}),
      });
      const action = await jev.shouldNotify({
        outcome: "review_addressed",
      });
      log.info("review-worker", "Review follow-up finished", {
        willPing: action,
        kind: isConflict ? "conflict" : "comment",
      });
      if (action === "now") {
        await notifier.notify({
          title: isConflict
            ? "Coder resolved merge conflicts"
            : "Addressed a review comment",
          body: [
            event.data.prUrl ?? event.data.repoUrl,
            "",
            event.data.comment,
          ]
            .filter(Boolean)
            .join("\n"),
        });
      }
      return {
        status: isConflict ? "conflicts_followed_up" : "followed_up",
        result,
      };
    });
  },
);
