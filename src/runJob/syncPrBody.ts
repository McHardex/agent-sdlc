import type { StartTaskResult } from "../ports.ts";
import {
  fetchPrReviewContext,
  type QualityGateReview,
} from "../qualityGate.ts";
import { log } from "../log.ts";

/** After a followUp, re-fetch PR body before PR Readiness Check. */
export async function syncOpenedPrBody(input: {
  who: string;
  current: StartTaskResult;
  refreshPrBody: boolean;
  fetchPrBody?: (prUrl: string) => Promise<string>;
}): Promise<{ opened: StartTaskResult; refreshPrBody: boolean }> {
  let { current: opened, refreshPrBody } = input;
  if (!opened.prUrl || !refreshPrBody) {
    return { opened, refreshPrBody };
  }
  refreshPrBody = false;
  try {
    const body = input.fetchPrBody
      ? await input.fetchPrBody(opened.prUrl)
      : (await fetchPrReviewContext(opened.prUrl)).body;
    if (body.trim()) opened = { ...opened, prBody: body };
  } catch (error) {
    log.warn("job", "Could not refresh PR body before PR Readiness Check", {
      ticket: input.who,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return { opened, refreshPrBody };
}

export type QualityGateAttemptFlags = {
  needsCiFix: boolean;
  needsConflictFix: boolean;
  needsQualityGateFix: boolean;
  lastQualityGate: QualityGateReview | null;
  lastError: string;
};

/** Reset CI/conflict/quality-gate retry flags after a fresh PR open. */
export function resetPostOpenFixFlags(): Pick<
  QualityGateAttemptFlags,
  "needsCiFix" | "needsConflictFix" | "needsQualityGateFix"
> {
  return {
    needsCiFix: false,
    needsConflictFix: false,
    needsQualityGateFix: false,
  };
}
