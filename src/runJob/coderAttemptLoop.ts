import type {
  CiPort,
  CloudAgentCoderPort,
  MemoryPort,
  NotifierPort,
  StartTaskResult,
} from "../ports.ts";
import { recordPrSpend } from "../budget.ts";
import { checkPrReadiness } from "../prReadinessCheck.ts";
import { runQualityGate } from "../qualityGate.ts";
import { runPostPrQualityGateWithFixes } from "./postPrQualityGate.ts";
import {
  conflictFollowUpComment,
  waitForPullRequestMergeState,
} from "../githubPrMerge.ts";
import type { CoderModelBand } from "../judge.ts";
import type { JudgePort } from "../judge.ts";
import { log } from "../log.ts";
import type { VerifyBand } from "../verifyContract.ts";
import { resetPostOpenFixFlags, syncOpenedPrBody } from "./syncPrBody.ts";
import { followThroughStackedPrLayer } from "./stackFollowThrough.ts";
import type { JobFinishHelpers } from "./finishJob.ts";
import { MAX_CLOUD_AGENT_CODER_ATTEMPTS, type RunJobInput } from "./types.ts";

export type CoderAttemptLoopInput = {
  runJobInput: RunJobInput;
  who: string;
  text: string;
  repoUrl: string;
  eventId: string;
  ticketId?: string;
  codingBrief: string;
  verifyBand: VerifyBand;
  notifyPriority: "P0" | "P1" | "P2" | undefined;
  modePick: { action: "plan" | "implement"; note?: string };
  modelId?: string;
  modelBand?: CoderModelBand;
  startingRef?: string;
  stackedPrId?: string;
  stackedPrLayer?: number;
  isDrain: boolean;
  coder: CloudAgentCoderPort;
  ci: CiPort;
  memory: MemoryPort;
  notifier: NotifierPort;
  judge: JudgePort;
  finish: JobFinishHelpers["finish"];
  maybeNotify: JobFinishHelpers["maybeNotify"];
  drainQueue: () => Promise<void>;
  qualityGate?: typeof runQualityGate;
};

/** Cloud Agent Coder start/followUp loop through PR readiness, quality gate, CI, and merge state. */
export async function runCoderAttemptLoop(
  input: CoderAttemptLoopInput,
): Promise<{ status: string; detail: string }> {
  const {
    runJobInput,
    who,
    text,
    repoUrl,
    eventId,
    ticketId,
    verifyBand,
    notifyPriority,
    modePick,
    modelId,
    startingRef,
    stackedPrId,
    stackedPrLayer,
    isDrain,
    coder,
    ci,
    memory,
    notifier,
    judge,
    finish,
    maybeNotify,
    drainQueue,
  } = input;

  let lastError = "unknown coder error";
  let opened: StartTaskResult | null = null;
  let needsCiFix = false;
  let needsConflictFix = false;
  let refreshPrBody = false;
  const qualityGateFn = input.qualityGate ?? runQualityGate;

  for (
    let attempt = 1;
    attempt <= MAX_CLOUD_AGENT_CODER_ATTEMPTS;
    attempt++
  ) {
    log.info("job", "Asking the coder to work", {
      ticket: who,
      attempt,
      of: MAX_CLOUD_AGENT_CODER_ATTEMPTS,
      fixingChecks: needsCiFix,
      fixingConflicts: needsConflictFix,
      fixingQualityGate: false,
    });
    try {
      if (!opened) {
        opened = await coder.startTask({
          repoUrl,
          task: input.codingBrief,
          mode: modePick.action,
          verifyBand,
          ...(modelId ? { modelId } : {}),
          ...(startingRef ? { startingRef } : {}),
        });
        if (ticketId && opened.agentId) {
          await memory.saveJob({
            eventId: `${eventId}-agent`,
            status: "running",
            detail: text,
            createdAt: new Date().toISOString(),
            ticketId,
            repoUrl,
            agentId: opened.agentId,
            ...(modelId ? { modelId } : {}),
            ...(opened.agentUrl ? { agentUrl: opened.agentUrl } : {}),
            ...(opened.activeRunId ? { activeRunId: opened.activeRunId } : {}),
            ...(opened.branch ? { branch: opened.branch } : {}),
            ...(stackedPrId ? { stackedPrId } : {}),
            ...(stackedPrLayer != null ? { stackedPrLayer } : {}),
          });
        }
        if (opened.needsHuman) {
          log.info("job", "Coder asked for a human decision", {
            ticket: who,
            question: opened.needsHuman.question.slice(0, 120),
            agentId: opened.agentId ?? null,
          });
          return finish("needs_you", opened.needsHuman.question, {
            ...(opened.branch ? { branch: opened.branch } : {}),
            ...(opened.agentId ? { agentId: opened.agentId } : {}),
            ...(opened.agentUrl ? { agentUrl: opened.agentUrl } : {}),
            ...(opened.activeRunId ? { activeRunId: opened.activeRunId } : {}),
            ...(modelId ? { modelId } : {}),
          });
        }
        if (!opened.prUrl) {
          throw new Error("Coder returned neither PR nor ASK_HUMAN");
        }
        log.info("job", "Coder opened a pull request", {
          ticket: who,
          prUrl: opened.prUrl,
          branch: opened.branch,
          ...(modelId ? { modelId } : {}),
        });
        ({ needsCiFix, needsConflictFix } = resetPostOpenFixFlags());
      } else if (needsConflictFix) {
        log.info("job", "Asking the coder to resolve merge conflicts", {
          ticket: who,
          prUrl: opened.prUrl,
        });
        await coder.followUp({
          repoUrl,
          branch: opened.branch,
          comment: lastError,
          ...(opened.agentId ? { agentId: opened.agentId } : {}),
          prUrl: opened.prUrl,
          ...(modelId ? { modelId } : {}),
        });
        needsConflictFix = false;
        refreshPrBody = true;
      } else if (needsCiFix) {
        log.info("job", "Asking the coder to fix failing checks", {
          ticket: who,
          prUrl: opened.prUrl,
        });
        await coder.followUp({
          repoUrl,
          branch: opened.branch,
          comment: `Fix CI failure: ${lastError}`,
          ...(opened.agentId ? { agentId: opened.agentId } : {}),
          prUrl: opened.prUrl,
          ...(modelId ? { modelId } : {}),
        });
        needsCiFix = false;
        refreshPrBody = true;
      }

      ({
        opened,
        refreshPrBody,
      } = await syncOpenedPrBody({
        who,
        current: opened,
        refreshPrBody,
        ...(runJobInput.fetchPrBody ? { fetchPrBody: runJobInput.fetchPrBody } : {}),
      }));

      const readiness = checkPrReadiness({
        prUrl: opened.prUrl!,
        task: text,
        prBody: opened.prBody ?? "",
        verifyBand,
        priority: notifyPriority,
      });
      if (!readiness.ok) {
        lastError = readiness.reasons.join("; ");
        log.warn("job", "Pull request is missing required details", {
          ticket: who,
          reasons: lastError,
          attempt,
        });
        await coder.followUp({
          repoUrl,
          branch: opened.branch,
          comment: [
            "PR Readiness Check failed — update this same PR (do not open another).",
            "",
            ...readiness.reasons.map((r, i) => `${i + 1}. ${r}`),
            "",
            "Fill ## Verification and ensure acceptance criteria appear in the PR body.",
          ].join("\n"),
          ...(opened.agentId ? { agentId: opened.agentId } : {}),
          prUrl: opened.prUrl,
          ...(modelId ? { modelId } : {}),
        });
        needsCiFix = false;
        needsConflictFix = false;
        refreshPrBody = true;
        continue;
      }

      const layerNote =
        stackedPrId && stackedPrLayer != null
          ? `Only layer ${stackedPrLayer} of stack ${stackedPrId} — ignore out-of-layer scope.`
          : undefined;
      const postPrGate = await runPostPrQualityGateWithFixes({
        who,
        ...(ticketId ? { ticketId } : {}),
        task: text,
        verifyBand,
        ...(layerNote ? { layerNote } : {}),
        opened,
        repoUrl,
        coder,
        memory,
        qualityGate: qualityGateFn,
        ...(modelId ? { modelId } : {}),
        ...(runJobInput.fetchPrBody ? { fetchPrBody: runJobInput.fetchPrBody } : {}),
      });
      opened = postPrGate.opened;
      if (!postPrGate.ok) {
        lastError = postPrGate.reason;
        log.warn("job", "Post-PR quality gate exhausted review-fix rounds", {
          ticket: who,
          reviewRounds: postPrGate.reviewRounds,
          followUpCount: postPrGate.followUpCount,
        });
        return finish("needs_you", postPrGate.reason);
      }

      const checks = await ci.observePullRequest({ prUrl: opened.prUrl! });
      const checkPlain =
        checks.outcome === "pass"
          ? "Checks look fine"
          : checks.outcome === "fail"
            ? "Checks failed"
            : checks.outcome === "needs_you"
              ? "Checks need a human decision"
              : "Checks still running";
      log.info("job", checkPlain, {
        ticket: who,
        outcome: checks.outcome,
        detail: checks.detail.slice(0, 120),
      });
      if (checks.outcome === "needs_you") {
        return finish("needs_you", checks.detail);
      }
      if (checks.outcome === "fail") {
        lastError = checks.detail;
        needsCiFix = true;
        continue;
      }

      const merge = await waitForPullRequestMergeState({
        prUrl: opened.prUrl!,
      });
      if (merge?.conflicting) {
        lastError = conflictFollowUpComment(merge);
        log.warn("job", "Pull request has merge conflicts", {
          ticket: who,
          prUrl: opened.prUrl,
          mergeableState: merge.mergeableState,
          baseRef: merge.baseRef,
        });
        needsConflictFix = true;
        continue;
      }
      if (merge && merge.mergeable === null) {
        log.info(
          "job",
          "Merge state still computing — continuing; cron will catch conflicts",
          { ticket: who, prUrl: opened.prUrl },
        );
      }

      const spend = await recordPrSpend({
        cost: opened.cost,
        usage: opened.usage,
        ...(ticketId ? { ticketId } : {}),
      });
      if (spend.skipped) {
        log.warn(
          "job",
          "No real cost yet from Cloud Agents — budget not updated",
          {
            ticket: who,
            daySpendUsd: spend.daySpendUsd,
            monthSpendUsd: spend.monthSpendUsd,
          },
        );
      } else {
        const sourcePlain =
          spend.source === "billed"
            ? "what Cursor charged"
            : spend.source === "list_price"
              ? "list price before discounts"
              : "token estimate (cost not settled yet)";
        log.info("job", "Recorded spend for this pull request", {
          ticket: who,
          addedUsd: spend.addedUsd,
          daySpendUsd: spend.daySpendUsd,
          monthSpendUsd: spend.monthSpendUsd,
          basedOn: sourcePlain,
        });
      }

      const result = await finish("pr_opened", opened.prUrl, {
        branch: opened.branch,
        ...(opened.agentId ? { agentId: opened.agentId } : {}),
        ...(opened.agentUrl ? { agentUrl: opened.agentUrl } : {}),
        ...(stackedPrId ? { stackedPrId } : {}),
        ...(stackedPrLayer != null ? { stackedPrLayer } : {}),
      });

      if (ticketId && stackedPrId && stackedPrLayer != null && opened.prUrl) {
        await followThroughStackedPrLayer({
          runJobInput,
          who,
          ticketId,
          eventId,
          repoUrl,
          stackedPrId,
          stackedPrLayer,
          opened,
          checks,
          judge,
          coder,
          ci,
          memory,
          notifier,
          maybeNotify,
        });
      }

      if (!isDrain) await drainQueue();
      return result;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      log.error("job", "Coder hit an error", {
        ticket: who,
        attempt,
        error: lastError,
      });
    }
  }

  const failed = await finish(
    "needs_you",
    `Cloud Agent Coder failed ${MAX_CLOUD_AGENT_CODER_ATTEMPTS} times: ${lastError}`,
  );
  if (!isDrain) await drainQueue();
  return failed;
}
