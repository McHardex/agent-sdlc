/**
 * Layer 2 — attention router for PR/results.
 * Judge chooses now | digest | silent (+ why); the manager delivers or holds.
 */
import { enqueueDigest } from "./digest.ts";
import type { NotifyJudgment, OutcomeKind } from "./judge.ts";
import type { JudgePort } from "./judge.ts";
import { log } from "./log.ts";
import type { NotifierPort, NotifyChoice, Priority } from "./ports.ts";

export type RouteAttentionInput = {
  judge: JudgePort;
  notifier: NotifierPort;
  outcome: OutcomeKind;
  title: string;
  body: string;
  /** When true, body is Telegram HTML (must not be escaped again). */
  bodyIsHtml?: boolean;
  priority?: Priority;
  choices?: NotifyChoice[];
  ticketId?: string;
  /** Log scope label (job, review, memory, …). */
  scope?: string;
  /** Ticket/job id for structured logs. */
  who?: string;
};

/**
 * Outcomes that must interrupt the human — never digest/silent.
 * Stress F4/F5/F9: Judge soft-routed these to digest and operators saw nothing.
 */
const FORCE_NOTIFY_NOW = new Set<OutcomeKind>([
  "needs_you",
  "pr_opened",
  "paused_budget",
]);

/** Ask Judge, then notify now, enqueue digest, or stay silent. Returns the judgment. */
export async function routeAttention(
  input: RouteAttentionInput,
): Promise<NotifyJudgment> {
  const {
    judge,
    notifier,
    outcome,
    title,
    body,
    bodyIsHtml,
    priority,
    choices,
    ticketId,
    scope = "attention",
    who,
  } = input;

  const ping = async (judgment: NotifyJudgment): Promise<NotifyJudgment> => {
    await notifier.notify({
      title,
      body,
      ...(bodyIsHtml ? { bodyIsHtml: true } : {}),
      ...(choices?.length ? { choices } : {}),
      ...(ticketId ? { ticketId } : {}),
    });
    return judgment;
  };

  if (FORCE_NOTIFY_NOW.has(outcome)) {
    const judgment: NotifyJudgment = {
      action: "now",
      reason: `policy:force-now (${outcome})`,
    };
    log.info(scope, "Attention route", {
      ...(who ? { ticket: who } : {}),
      outcome,
      action: judgment.action,
      why: judgment.reason,
    });
    return ping(judgment);
  }

  const judgment = await judge.shouldNotify({
    outcome,
    title,
    body,
    ...(priority ? { priority } : {}),
  });

  log.info(scope, "Attention route", {
    ...(who ? { ticket: who } : {}),
    outcome,
    action: judgment.action,
    why: judgment.reason,
  });

  if (judgment.action === "now") {
    return ping(judgment);
  }

  if (judgment.action === "digest") {
    await enqueueDigest({
      title,
      body,
      outcome,
      reason: judgment.reason,
      ...(priority ? { priority } : {}),
    });
    return judgment;
  }

  return judgment;
}
