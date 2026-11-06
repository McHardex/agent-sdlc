import type {
  CiObservation,
  CiPort,
  CloudAgentCoderPort,
  MemoryPort,
  NotifierPort,
  StartTaskResult,
} from "../ports.ts";
import type { JudgePort, OutcomeKind } from "../judge.ts";
import { log } from "../log.ts";
import { markStackedPrLayerCiGreen, markStackedPrLayerPrOpened } from "../stackedPrs.ts";
import type { RunJobInput } from "./types.ts";

type MaybeNotify = (args: {
  outcome: OutcomeKind;
  title: string;
  body: string;
  notifyTicketId?: string;
}) => Promise<void>;

/** Post-open stacked PR: GitHub normalize, CI wait, promote next layer. */
export async function followThroughStackedPrLayer(input: {
  runJobInput: RunJobInput;
  who: string;
  ticketId: string;
  eventId: string;
  repoUrl: string;
  stackedPrId: string;
  stackedPrLayer: number;
  opened: StartTaskResult;
  checks: CiObservation;
  judge: JudgePort;
  coder: CloudAgentCoderPort;
  ci: CiPort;
  memory: MemoryPort;
  notifier: NotifierPort;
  maybeNotify: MaybeNotify;
}): Promise<void> {
  const {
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
  } = input;

  if (!opened.prUrl) return;

  try {
    const { normalizeOpenedStackedPrLayer } = await import(
      "../stackedPrNormalize.ts"
    );
    const normalized = await normalizeOpenedStackedPrLayer({
      ticketId: stackedPrId,
      layerIndex: stackedPrLayer,
      prUrl: opened.prUrl,
      branch: opened.branch,
      ...(opened.agentId ? { agentId: opened.agentId } : {}),
      ...(opened.agentUrl ? { agentUrl: opened.agentUrl } : {}),
    });
    if (normalized.prUrl !== opened.prUrl) {
      await memory.saveJob({
        eventId: `${eventId}-stack-canonical`,
        status: "pr_opened",
        detail: normalized.prUrl,
        createdAt: new Date().toISOString(),
        ticketId,
        repoUrl,
        branch: normalized.branch,
        ...(opened.agentId ? { agentId: opened.agentId } : {}),
        ...(opened.agentUrl ? { agentUrl: opened.agentUrl } : {}),
        stackedPrId,
        stackedPrLayer,
      });
      await maybeNotify({
        outcome: "pr_opened",
        title: "PR ready for your review",
        body: [
          normalized.prUrl,
          "",
          `GitHub stacked layer ${stackedPrLayer} (canonical branch \`${normalized.branch}\`).`,
          normalized.githubStackedPrNumber
            ? `GitHub stack #${normalized.githubStackedPrNumber}`
            : "Stack map appears on GitHub once layer 2+ is linked.",
        ].join("\n"),
        notifyTicketId: ticketId,
      });
    }

    const layerPrUrl = normalized.prUrl;
    const layerBranch = normalized.branch;
    const { waitForCiObservation } = await import("../ci.ts");
    let layerChecks = checks;
    if (layerChecks.outcome === "pending") {
      log.info("job", "Waiting for stack-layer CI before promote", {
        ticket: who,
        layer: stackedPrLayer,
        prUrl: layerPrUrl,
      });
      layerChecks = await waitForCiObservation({
        ci,
        prUrl: layerPrUrl,
        initial: layerChecks,
        ...(runJobInput.stackedPrCiWait
          ? {
              force: true,
              ...(runJobInput.stackedPrCiWait.attempts != null
                ? { attempts: runJobInput.stackedPrCiWait.attempts }
                : {}),
              ...(runJobInput.stackedPrCiWait.delayMs != null
                ? { delayMs: runJobInput.stackedPrCiWait.delayMs }
                : {}),
            }
          : {}),
      });
      log.info("job", "Stack-layer CI wait finished", {
        ticket: who,
        layer: stackedPrLayer,
        outcome: layerChecks.outcome,
        detail: layerChecks.detail.slice(0, 120),
      });
    }
    if (layerChecks.outcome === "pass") {
      await markStackedPrLayerCiGreen({
        ticketId: stackedPrId,
        layerIndex: stackedPrLayer,
        prUrl: layerPrUrl,
        branch: layerBranch,
        ...(opened.agentId ? { agentId: opened.agentId } : {}),
        ...(opened.agentUrl ? { agentUrl: opened.agentUrl } : {}),
      });
      const { maybePromoteNextStackedPrLayer } = await import(
        "../promoteStackedPrs.ts"
      );
      const promoted = await maybePromoteNextStackedPrLayer({
        ticketId: stackedPrId,
        judge,
        coder,
        ci,
        memory,
        notifier,
      });
      if (!promoted.promoted) {
        const { maybeNotifyStackedPrMergeGuide } = await import(
          "../stackedPrMergeGuide.ts"
        );
        await maybeNotifyStackedPrMergeGuide({
          ticketId: stackedPrId,
          notifier,
        });
      }
    } else if (layerChecks.outcome === "fail") {
      log.warn("job", "Stack layer CI failed after wait — not promoting", {
        ticket: who,
        layer: stackedPrLayer,
        detail: layerChecks.detail.slice(0, 160),
      });
    }
  } catch (error) {
    const err = error instanceof Error ? error.message : String(error);
    log.error("job", "Stack normalize / GitHub register failed", {
      ticket: who,
      err,
    });
    await maybeNotify({
      outcome: "needs_you",
      title: "GitHub stack setup failed",
      body: [
        `Ticket ${who} layer ${stackedPrLayer}: could not normalize/register the GitHub stack.`,
        err.slice(0, 280),
        "",
        "No fake stack — fix auth/API or retry. PR may still be open as a lone PR.",
        opened.prUrl,
      ].join("\n"),
      notifyTicketId: ticketId,
    });
    await markStackedPrLayerPrOpened({
      ticketId: stackedPrId,
      layerIndex: stackedPrLayer,
      prUrl: opened.prUrl,
      ...(opened.branch ? { branch: opened.branch } : {}),
      ...(opened.agentId ? { agentId: opened.agentId } : {}),
      ...(opened.agentUrl ? { agentUrl: opened.agentUrl } : {}),
    });
  }
}
