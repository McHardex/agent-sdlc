/**
 * Watch open agent PRs for new review comments / conflicts every 5 minutes.
 * Housekeeping (stale jobs, reconcile, compact, prune) rides along here.
 */
import { inngest } from "./client.ts";
import { pollAndSendReviews } from "./reviewIntake.ts";
import { clearStaleJobs } from "./staleJobs.ts";
import { compactMemory, memory } from "./memory.ts";
import { pruneFinishedCloudAgents } from "./cloudAgentPrune.ts";
import { meterCloudAgentRuns } from "./cloudAgentSpend.ts";
import { loadPlugs } from "./plugs.ts";
import { reconcilePullRequests } from "./reconcilePrs.ts";
import { isAcceptingWork } from "./workspace.ts";
import { canonicalizeRememberedGithubTicketIds } from "./jobTicketMigrate.ts";
import { log } from "./log.ts";
import { REVIEW_WATCH_CRON } from "./factorySchedule.ts";

export const reviewWatchWorker = inngest.createFunction(
  {
    id: "review-watch",
    triggers: [{ cron: REVIEW_WATCH_CRON }],
  },
  async ({ step }) => {
    const staleCleared = await step.run("clear-stale", async () =>
      clearStaleJobs({ memory }),
    );
    const prSync = await step.run("reconcile-prs", async () => {
      const plugs = await loadPlugs();
      return reconcilePullRequests({
        memory,
        judge: plugs.judge,
        notifier: plugs.notifier,
      });
    });
    await step.run("compact-memory", async () => compactMemory(memory));
    const migratedIds = await step.run("migrate-ticket-ids", async () =>
      canonicalizeRememberedGithubTicketIds({ memory }),
    );
    const prunedAgents = await step.run("prune-cloud-agents", async () => {
      try {
        return await pruneFinishedCloudAgents({ memory });
      } catch (error) {
        log.warn("review-watch", "Cloud Agent prune skipped", {
          error: error instanceof Error ? error.message : String(error),
        });
        return { archived: [], skipped: 0, errors: [String(error)] };
      }
    });

    const spend = await step.run("meter-cloud-agent-spend", async () => {
      try {
        return await meterCloudAgentRuns({ memory });
      } catch (error) {
        log.warn("review-watch", "Spend meter skipped", {
          error: error instanceof Error ? error.message : String(error),
        });
        return { metered: 0, addedUsd: 0, skipped: String(error) };
      }
    });

    const accepting = await step.run("check-run-state", async () =>
      isAcceptingWork(),
    );
    if (!accepting) {
      log.info("review-watch", "Skipping PR poll — workspace not running");
      return {
        mode: "stopped",
        skippedNotRunning: true,
        staleCleared,
        prSync,
        prunedAgents,
        migratedIds,
        spend,
      };
    }

    const reviews = await step.run("poll-reviews", async () =>
      pollAndSendReviews(),
    );
    log.info("review-watch", "5m PR watch finished", {
      newReviews: reviews.count,
      openPullRequests: reviews.openPrs,
      archivedAgents: prunedAgents.archived.length,
      migratedIds,
    });
    return { reviews, prunedAgents, staleCleared, prSync, migratedIds, spend };
  },
);
