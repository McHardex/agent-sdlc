import {
  deriveAcceptanceCriteria,
  prBodyCoversCriteria,
} from "./acceptance.ts";
import { prBodyHasVerification } from "./verifyContract.ts";

export type DodResult = {
  ok: boolean;
  reasons: string[];
};

/**
 * Definition-of-done before we notify "PR ready".
 * Criteria + ## Verification must appear in the PR body.
 */
export function checkDefinitionOfDone({
  prUrl,
  task,
  prBody,
}: {
  prUrl: string;
  task: string;
  prBody: string;
}): DodResult {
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
  }

  return { ok: reasons.length === 0, reasons };
}
