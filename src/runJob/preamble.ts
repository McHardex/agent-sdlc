import { isDailyBudgetWaived } from "../budget.ts";
import { log } from "../log.ts";
import { ageMs, clearStaleJobs, isStaleJob } from "../staleJobs.ts";
import {
  BLOCKING_JOB_STATUSES,
  latestByTicketId,
} from "../jobState.ts";
import type { RunJobInput } from "./types.ts";

export type JobFinishResult = { status: string; detail: string };

type FinishFn = (
  status: string,
  detail: string,
) => Promise<JobFinishResult>;

/**
 * Dedupe by ticket + budget caps before classify/coding side effects.
 * Returns a terminal result when the job should not proceed; null to continue.
 */
export async function earlyExitIfDuplicateOrOverBudget(
  input: RunJobInput,
  ctx: { who: string; finish: FinishFn },
): Promise<JobFinishResult | null> {
  const {
    memory,
    ticketId,
    isDrain = false,
    dailySpendUsd,
    dailyCapUsd,
    monthlySpendUsd,
    monthlyCapUsd,
  } = input;
  const { who, finish } = ctx;

  if (ticketId && !isDrain) {
    await clearStaleJobs({ memory });
    const prior = latestByTicketId(await memory.listJobs()).get(ticketId);
    if (prior && BLOCKING_JOB_STATUSES.has(prior.status) && !isStaleJob(prior)) {
      const ageMinutes = Math.round(ageMs(prior) / 60_000);
      if (prior.status === "running" || prior.status === "queued") {
        log.warn("job", "Still in progress — not starting again yet", {
          ticket: ticketId,
          status: prior.status,
          ageMinutes,
        });
      }
      return finish(
        "ignored_duplicate",
        `ticket ${ticketId} already ${prior.status}`,
      );
    }
  }

  if (monthlySpendUsd >= monthlyCapUsd) {
    return finish(
      "paused_budget",
      `month spent ${monthlySpendUsd} of ${monthlyCapUsd}`,
    );
  }

  if (dailySpendUsd >= dailyCapUsd && !(await isDailyBudgetWaived())) {
    return finish("paused_budget", `spent ${dailySpendUsd} of ${dailyCapUsd}`);
  }

  return null;
}
