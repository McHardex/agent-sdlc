import {
  deriveAcceptanceCriteria,
  prBodyCoversCriteria,
} from "./acceptance.ts";
import type { Priority } from "./ports.ts";
import {
  pickVerifyBand,
  prBodyHasHeavyMattVerification,
  prBodyHasVerification,
  requiresPrePrMattReview,
  type VerifyBand,
} from "./verifyContract.ts";

export type PrReadinessResult = {
  ok: boolean;
  reasons: string[];
};

/**
 * PR Readiness Check — checks that the PR is ready to call done:
 * real URL, acceptance criteria, and Verification in the body —
 * before we notify "PR ready".
 */
export function checkPrReadiness({
  prUrl,
  task,
  prBody,
  verifyBand: verifyBandInput,
  priority,
}: {
  prUrl: string;
  task: string;
  prBody: string;
  /** When omitted, computed from ticket text (+ optional Judge priority). */
  verifyBand?: VerifyBand;
  priority?: Priority;
}): PrReadinessResult {
  const verifyBand =
    verifyBandInput ?? pickVerifyBand({ task, priority });
  const reasons: string[] = [];

  if (!task.trim()) {
    reasons.push("task is empty");
  }

  // Require a numeric GitHub pull URL (rejects placeholders like /pull/dedupe).
  if (!/^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/.test(prUrl)) {
    reasons.push("prUrl is not a GitHub pull request URL");
  }

  const criteria = deriveAcceptanceCriteria(task);
  if (criteria.length === 0) {
    reasons.push("no acceptance criteria derived from task");
  } else if (!prBodyCoversCriteria({ prBody, criteria })) {
    reasons.push("PR body does not include the task acceptance criteria");
  }

  if (!prBodyHasVerification(prBody)) {
    reasons.push(
      "PR body is missing a filled ## Verification section (band + what you checked)",
    );
  } else if (
    requiresPrePrMattReview(verifyBand) &&
    !prBodyHasHeavyMattVerification(prBody)
  ) {
    reasons.push(
      "PR body ## Verification must show pre-PR Matt Spec+Standards completion (heavy band)",
    );
  }

  return { ok: reasons.length === 0, reasons };
}
