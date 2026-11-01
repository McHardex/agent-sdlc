/**
 * Layer 2 — attention router for PR/results.
 * Jev chooses now | digest | silent (+ why); the manager delivers or holds.
 */
import { enqueueDigest } from "./digest.ts";
import type { NotifyJudgment, OutcomeKind } from "./jev.ts";
import type { JevPort } from "./jev.ts";
import { log } from "./log.ts";
import type { NotifierPort, NotifyChoice, Priority } from "./ports.ts";

export type RouteAttentionInput = {
  jev: JevPort;
  notifier: NotifierPort;
  outcome: OutcomeKind;
  title: string;
  body: string;
  priority?: Priority;
  choices?: NotifyChoice[];
  ticketId?: string;
  /** Log scope label (job, review, memory, …). */
  scope?: string;
  /** Ticket/job id for structured logs. */
  who?: string;
};

/** Ask Jev, then notify now, enqueue digest, or stay silent. Returns the judgment. */
export async function routeAttention(
  input: RouteAttentionInput,
): Promise<NotifyJudgment> {
  const {
    jev,
    notifier,
    outcome,
    title,
    body,
    priority,
    choices,
    ticketId,
    scope = "attention",
    who,
  } = input;

  const judgment = await jev.shouldNotify({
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
    await notifier.notify({
      title,
      body,
      ...(choices?.length ? { choices } : {}),
      ...(ticketId ? { ticketId } : {}),
    });
    return judgment;
  }

  if (judgment.action === "digest") {
    await enqueueDigest({
      title,
      body,
      outcome,
      reason: judgment.reason,
    });
    return judgment;
  }

  return judgment;
}
