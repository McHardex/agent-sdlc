import type {
  CloudAgentCoderPort,
  MemoryPort,
  StartTaskResult,
} from "../ports.ts";
import { postPrCoderFollowUp } from "../postPrAutomatedCap.ts";
import {
  formatQualityGateFollowUp,
  runQualityGate,
  type QualityGateReview,
} from "../qualityGate.ts";
import { log } from "../log.ts";
import type { VerifyBand } from "../verifyContract.ts";
import { syncOpenedPrBody } from "./syncPrBody.ts";
import { MAX_POST_PR_QUALITY_GATE_ROUNDS } from "./types.ts";

export { MAX_POST_PR_QUALITY_GATE_ROUNDS };

export function qualityGateFindingCount(review: QualityGateReview): number {
  const spec = review.specFindings?.length ?? 0;
  const standards = review.standardsFindings?.length ?? 0;
  const combined = review.findings?.length ?? 0;
  return Math.max(combined, spec + standards);
}

/** Clean when Spec + Standards axes report zero actionable findings. */
export function isPostPrQualityGateClean(review: QualityGateReview): boolean {
  return review.clean && qualityGateFindingCount(review) === 0;
}

export type PostPrQualityGateResult =
  | {
      ok: true;
      opened: StartTaskResult;
      lastReview: QualityGateReview;
      reviewRounds: number;
      followUpCount: number;
    }
  | {
      ok: false;
      reason: string;
      opened: StartTaskResult;
      lastReview: QualityGateReview | null;
      reviewRounds: number;
      followUpCount: number;
    };

/**
 * Post-PR Matt Spec+Standards (Manager LLM fresh eyes on PR diff).
 * Review → coder fix on same PR → re-review until clean or round cap.
 * Fix follow-ups share the per-PR automated cap via postPrCoderFollowUp.
 */
export async function runPostPrQualityGateWithFixes(input: {
  who: string;
  ticketId?: string;
  task: string;
  verifyBand: VerifyBand;
  layerNote?: string;
  opened: StartTaskResult;
  repoUrl: string;
  modelId?: string;
  coder: CloudAgentCoderPort;
  memory: MemoryPort;
  qualityGate?: typeof runQualityGate;
  fetchPrBody?: (prUrl: string) => Promise<string>;
}): Promise<PostPrQualityGateResult> {
  const qualityGateFn = input.qualityGate ?? runQualityGate;
  let opened = input.opened;
  let followUpCount = 0;
  let lastReview: QualityGateReview | null = null;

  for (
    let round = 1;
    round <= MAX_POST_PR_QUALITY_GATE_ROUNDS;
    round += 1
  ) {
    lastReview = await qualityGateFn({
      ...(input.ticketId ? { ticketId: input.ticketId } : {}),
      task: input.task,
      prUrl: opened.prUrl!,
      verifyBand: input.verifyBand,
      ...(input.layerNote ? { layerNote: input.layerNote } : {}),
    });

    const findingCount = qualityGateFindingCount(lastReview);
    log.info("job", "Post-PR quality gate review", {
      ticket: input.who,
      round,
      of: MAX_POST_PR_QUALITY_GATE_ROUNDS,
      clean: isPostPrQualityGateClean(lastReview),
      findings: findingCount,
      spec: lastReview.specFindings?.length ?? 0,
      standards: lastReview.standardsFindings?.length ?? 0,
    });

    if (isPostPrQualityGateClean(lastReview)) {
      return {
        ok: true,
        opened,
        lastReview,
        reviewRounds: round,
        followUpCount,
      };
    }

    if (round >= MAX_POST_PR_QUALITY_GATE_ROUNDS) {
      const summary =
        lastReview.findings.join("; ") || lastReview.summary || "not clean";
      return {
        ok: false,
        reason: `Post-PR Spec+Standards quality gate still has findings after ${MAX_POST_PR_QUALITY_GATE_ROUNDS} review-fix rounds: ${summary}`,
        opened,
        lastReview,
        reviewRounds: round,
        followUpCount,
      };
    }

    const prUrl = opened.prUrl!;
    const summary =
      lastReview.findings.join("; ") || lastReview.summary || "not clean";

    const followResult = await postPrCoderFollowUp({
      memory: input.memory,
      coder: input.coder,
      source: "quality-gate",
      eventTag: `${input.who}-r${round}`,
      ...(input.ticketId ? { ticketId: input.ticketId } : {}),
      followUp: {
        repoUrl: input.repoUrl,
        branch: opened.branch,
        comment: formatQualityGateFollowUp(lastReview),
        ...(opened.agentId ? { agentId: opened.agentId } : {}),
        prUrl,
        ...(input.modelId ? { modelId: input.modelId } : {}),
      },
    });

    if (!followResult.ok) {
      return {
        ok: false,
        reason: `Post-PR automated follow-up cap reached before another quality-gate fix: ${summary}`,
        opened,
        lastReview,
        reviewRounds: round,
        followUpCount,
      };
    }

    followUpCount += 1;

    ({ opened } = await syncOpenedPrBody({
      who: input.who,
      current: opened,
      refreshPrBody: true,
      ...(input.fetchPrBody ? { fetchPrBody: input.fetchPrBody } : {}),
    }));
  }

  return {
    ok: false,
    reason: "Post-PR quality gate loop ended unexpectedly",
    opened,
    lastReview,
    reviewRounds: MAX_POST_PR_QUALITY_GATE_ROUNDS,
    followUpCount,
  };
}
