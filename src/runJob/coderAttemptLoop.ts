import type {
  CiPort,
  CloudAgentCoderPort,
  MemoryPort,
  NotifierPort,
  StartTaskResult,
} from "../ports.ts";
import { meterCloudAgentRuns } from "../cloudAgentSpend.ts";
import {
  isAgentCapError,
  latestAgentIdForTicket,
  MAX_CLOUD_AGENTS_PER_TICKET,
} from "../cloudAgentLedger.ts";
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
import { reactivateTicketCloudAgent } from "../jobArchive.ts";
import { humanizeJobBlockerAsk } from "../jobBlockerAsk.ts";
import { formatDecisionAsk } from "../operatorNotify.ts";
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

async function meterSpendQuietly(who: string, memory: MemoryPort) {
  try {
    const metered = await meterCloudAgentRuns({ memory });
    if (metered.metered > 0) {
      log.info("job", "Recorded Cloud Agent spend", {
        ticket: who,
        runs: metered.metered,
        addedUsd: metered.addedUsd,
      });
    }
  } catch (error) {
    log.warn("job", "Spend meter failed — cron will retry", {
      ticket: who,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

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
        const prior = ticketId
          ? await reactivateTicketCloudAgent({ memory, ticketId })
          : { agentUnarchived: false };

        // Cursor caps concurrent Cloud Agents. If we already have one for this
        // ticket, always reuse it — never unarchive + startTask (that would be 2).
        if (prior.agentId) {
          const branch = prior.branch || startingRef || "main";
          log.info("job", "Reusing Cloud Agent from before archive", {
            ticket: who,
            agentId: prior.agentId,
            branch,
            prUrl: prior.prUrl ?? null,
            agentUnarchived: prior.agentUnarchived,
          });
          try {
            const followed = await coder.followUp({
              repoUrl,
              branch,
              comment: [
                "Continue this ticket after it was archived and picked up again.",
                prior.prUrl
                  ? "Stay on this branch / PR — do not open a second PR."
                  : "Continue on this agent; open a PR on this branch if one does not exist yet.",
                "",
                input.codingBrief,
              ].join("\n"),
              agentId: prior.agentId,
              ...(prior.prUrl ? { prUrl: prior.prUrl } : {}),
              mode: modePick.action === "plan" ? "plan" : "agent",
              ...(modelId ? { modelId } : {}),
              ...(ticketId ? { ticketId } : {}),
            });
            opened = {
              branch: followed.branch || branch,
              agentId: prior.agentId,
              ...(followed.prUrl || prior.prUrl
                ? { prUrl: followed.prUrl || prior.prUrl }
                : {}),
              ...(prior.agentUrl ? { agentUrl: prior.agentUrl } : {}),
              ...(followed.needsHuman
                ? { needsHuman: followed.needsHuman }
                : {}),
            };
            if (!opened.prUrl && !opened.needsHuman) {
              return finish(
                "needs_you",
                "Reactivated the existing Cloud Agent (no new agent — Cursor seat limit). No PR was on file yet; reply to steer it, or say clear when a PR is ready.",
                {
                  branch,
                  agentId: prior.agentId,
                  ...(prior.agentUrl ? { agentUrl: prior.agentUrl } : {}),
                  ...(modelId ? { modelId } : {}),
                },
              );
            }
          } catch (reuseErr) {
            // Agent gone / unusable — only then create one new seat.
            log.warn("job", "Prior Cloud Agent reuse failed — starting one new agent", {
              ticket: who,
              agentId: prior.agentId,
              error:
                reuseErr instanceof Error
                  ? reuseErr.message.slice(0, 160)
                  : String(reuseErr).slice(0, 160),
            });
            opened = await coder.startTask({
              repoUrl,
              task: input.codingBrief,
              mode: modePick.action,
              verifyBand,
              ...(modelId ? { modelId } : {}),
              ...(ticketId ? { ticketId } : {}),
              ...(startingRef ? { startingRef } : {}),
              ...(prior.branch && !startingRef
                ? { startingRef: prior.branch }
                : {}),
            });
          }
        } else {
          const known = ticketId ? await latestAgentIdForTicket(ticketId) : undefined;
          if (known) {
            log.info("job", "Reusing the ticket's existing Cloud Agent", {
              ticket: who,
              agentId: known,
            });
            try {
              const followed = await coder.followUp({
                repoUrl,
                branch: startingRef || "main",
                comment: [
                  "Continue this ticket on the existing agent.",
                  "Do not open a second PR.",
                  "",
                  input.codingBrief,
                ].join("\n"),
                agentId: known,
                mode: modePick.action === "plan" ? "plan" : "agent",
                ...(modelId ? { modelId } : {}),
                ...(ticketId ? { ticketId } : {}),
              });
              opened = {
                branch: followed.branch || startingRef || "main",
                agentId: known,
                ...(followed.prUrl ? { prUrl: followed.prUrl } : {}),
                ...(followed.needsHuman ? { needsHuman: followed.needsHuman } : {}),
              };
            } catch (reuseErr) {
              log.warn("job", "Known Cloud Agent reuse failed — starting one new agent", {
                ticket: who,
                agentId: known,
                error:
                  reuseErr instanceof Error
                    ? reuseErr.message.slice(0, 160)
                    : String(reuseErr).slice(0, 160),
              });
              opened = await coder.startTask({
                repoUrl,
                task: input.codingBrief,
                mode: modePick.action,
                verifyBand,
                ...(modelId ? { modelId } : {}),
                ...(ticketId ? { ticketId } : {}),
                ...(startingRef ? { startingRef } : {}),
              });
            }
          } else {
            opened = await coder.startTask({
              repoUrl,
              task: input.codingBrief,
              mode: modePick.action,
              verifyBand,
              ...(modelId ? { modelId } : {}),
              ...(ticketId ? { ticketId } : {}),
              ...(startingRef ? { startingRef } : {}),
            });
          }
        }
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
          return finish(
            "needs_you",
            formatDecisionAsk(
              opened.needsHuman.question,
              String(text || who).slice(0, 240),
            ),
            {
              ...(opened.branch ? { branch: opened.branch } : {}),
              ...(opened.agentId ? { agentId: opened.agentId } : {}),
              ...(opened.agentUrl ? { agentUrl: opened.agentUrl } : {}),
              ...(opened.activeRunId
                ? { activeRunId: opened.activeRunId }
                : {}),
              ...(modelId ? { modelId } : {}),
            },
          );
        }
        if (!opened.prUrl) {
          throw new Error("Coder returned neither PR nor ASK_HUMAN");
        }
        log.info("job", "Coder opened a pull request", {
          ticket: who,
          prUrl: opened.prUrl,
          branch: opened.branch,
          ...(modelId ? { modelId } : {}),
          ...(ticketId ? { ticketId } : {}),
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
          ...(ticketId ? { ticketId } : {}),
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
          ...(ticketId ? { ticketId } : {}),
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
          ...(ticketId ? { ticketId } : {}),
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

      await meterSpendQuietly(who, memory);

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
      if (isAgentCapError(error)) {
        await meterSpendQuietly(who, memory);
        const failed = await finish(
          "needs_you",
          `This ticket already used ${MAX_CLOUD_AGENTS_PER_TICKET} Cloud Agents in the last 24h, so I stopped instead of starting another. Retry anyway?`,
        );
        if (!isDrain) await drainQueue();
        return failed;
      }
      // Billing / auth / refused task won't succeed on the next identical create.
      if (
        /usage_limit_exceeded|prepaid balance|Invalid User API Key|unauthorized|not_a_coding_task/i.test(
          lastError,
        )
      ) {
        break;
      }
    }
  }

  await meterSpendQuietly(who, memory);
  const human = await humanizeJobBlockerAsk({
    rawError: lastError,
    ...(ticketId ? { ticketId } : {}),
    attempts: MAX_CLOUD_AGENT_CODER_ATTEMPTS,
  });
  const failed = await finish("needs_you", human.detail);
  if (!isDrain) await drainQueue();
  return failed;
}
