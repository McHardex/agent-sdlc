/**
 * Deterministic chat routing — do not rely on the Manager LLM alone for
 * high-confidence Telegram turns (yes / retry / PR already exists).
 */
import type { HumanReplyJudgment } from "./judge.ts";
import { decisionOnly } from "./humanReplyCompose.ts";
import type { JobRecord } from "./ports.ts";
import { latestByTicketId } from "./jobState.ts";

/** Short accept / retry / numbered yes answers for an open needs_you. */
export function looksLikeNeedsYouAnswer(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 320) return false;
  if (/\?$/.test(t)) return false; // questions stay on the desk
  // Questions and explanations are not decision answers — even if they start with "ok".
  if (/\b(why|how|what|who|when|where)\b/i.test(t)) {
    return false;
  }
  if (/\b(but|though|should not|doesn't|don't)\b/i.test(t) && /\bretry\b/i.test(t)) {
    return false;
  }
  if (
    /^(yes|y|ok|okay|sure|lgtm|go|proceed|accept|continue|retry|fixed|topped up|done|got it|map clear)(\b|[!.\s]|$)/i.test(
      t,
    )
  ) {
    return true;
  }
  // "1 yes, 2 yes" / "1: yes 2: yes" / "yes to all"
  if (/yes\s+to\s+all/i.test(t)) return true;
  if (/^\d+\s*(yes|y)?([,;\s]+\d+\s*(yes|y)?)*\.?$/i.test(t)) return true;
  if (/\bretry\b/i.test(t) && t.length <= 48 && !looksLikeQuestion(t)) {
    return true;
  }
  return false;
}

/** Human says a PR already exists and wants the factory to attach it. */
/** Thumbs-up / ok should not steer the coder. */
export function looksLikeBareAck(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 24) return false;
  return /^(ok|okay|k|thanks|thank you|ty|got it|👍|👌|✅)[.!\s👍👌✅]*$/i.test(
    t,
  );
}

/** A question stays on the desk — not Orient, not a coding steer. */
export function looksLikeQuestion(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/\?\s*$/.test(t)) return true;
  return /^(what|why|how|when|where|who|which)\b/i.test(t);
}

export function looksLikeSyncPrRequest(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/\d+/i.test(t)) {
    return true;
  }
  if (
    /\b(merged|completed|already done|task is complete|mark(ed)?\s+done)\b/i.test(
      t,
    ) &&
    (/\b(pr|pull|ticket|task|issue)\b/i.test(t) ||
      /#\d+\b/.test(t) ||
      /\b(luckzone|luck\s*zone)\b/i.test(t))
  ) {
    return true;
  }
  if (/\bmerged\b/i.test(t) && /\btrust\s+me\b/i.test(t)) {
    return true;
  }
  if (
    /\b(pr|pull request)\b/i.test(t) &&
    /\b(exist|exists|already|open|link|retrieve|update|attach|find|look\s*up|in review)\b/i.test(
      t,
    )
  ) {
    return true;
  }
  if (/retrieve it yourself|look it up|update cos a pr|update because a pr/i.test(t)) {
    return true;
  }
  return false;
}

/** Operator asked to start or resume the factory from Telegram (not only the UI). */
/** Short resume / unpause without a long LLM desk turn. */
export function looksLikeResumeNow(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 120) return false;
  return (
    /^resume\s+now\.?$/i.test(t) ||
    (/\b(restart(ed)?|resume(d)?|unpause)\b/i.test(t) &&
      /\b(factory|intake|pipeline|work)\b/i.test(t))
  );
}

/** Resume a ticket that hit `paused_budget`, not a merged `pr_closed` row. */
export function looksLikeResumePausedJob(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 200) return false;
  if (/\bnext\s+ticket\b/i.test(t)) return false;
  return (
    /^resume\s+(the\s+)?paused\s+(job|ticket)/i.test(t) ||
    (/\bresume\b/i.test(t) &&
      /\bpaused\b/i.test(t) &&
      /\b(job|ticket|work)\b/i.test(t))
  );
}

/** Operator explicitly bypasses the daily spend cap (Telegram). */
export function looksLikeBudgetOverride(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 280) return false;
  if (/\bI\s+can\s+overrid/i.test(t)) return true;
  if (/\bstart\s+it\s+(anyway|now|jow)\b/i.test(t)) return true;
  if (
    /\b(overrid(e|ing)|anyway|despite)\b/i.test(t) &&
    (/\b(budget|cap|limit|spend)\b/i.test(t) ||
      /\bstart\b/i.test(t) ||
      /\bqueue\b/i.test(t))
  ) {
    return true;
  }
  if (/\bno\s+need\s+to\s+queue\b/i.test(t) && /\bstart\b/i.test(t)) {
    return true;
  }
  return false;
}

/** Most recent budget-paused ticket — what “resume the paused job” usually means. */
export function pickNextPausedBudgetTicket(
  jobs: JobRecord[],
): string | undefined {
  const latest = latestByTicketId(jobs);
  const paused = [...latest.values()].filter(
    (j) => j.status === "paused_budget" && j.ticketId,
  );
  if (paused.length === 0) return undefined;
  paused.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return paused[0]!.ticketId;
}

export function looksLikeFactoryStartIntent(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 280) return false;
  if (/\b(stop|pause)\b/i.test(t) && !/\b(restart|resume|start)\b/i.test(t)) {
    return false;
  }
  return (
    /\b(restart(ed)?|resume(d)?|unpause|start(ed)?)\b/i.test(t) &&
    /\b(factory|intake|pipeline|desk)\b/i.test(t)
  );
}

export function isProductNeedsYouDetail(detail: string): boolean {
  return /^##\s*(Grill|Decision|Orient|Wayfinder)\b/im.test(detail);
}

export function isSetupBlockedDetail(detail: string): boolean {
  return /^##\s*Setup blocked\b/im.test(detail);
}

type OpenWait = { ticketId: string; detail: string };

/**
 * Ticket a short yes/retry belongs to, using only local memory.
 * Returns nothing when more than one product wait could match — that needs the Judge.
 */
export function unambiguousNeedsYouTicket(
  open: OpenWait[],
  text: string,
  focusTicketId?: string,
): string | undefined {
  if (open.length === 0) return undefined;
  const named = open.filter((o) =>
    text.toLowerCase().includes(o.ticketId.toLowerCase()),
  );
  if (named.length === 1) return named[0]!.ticketId;
  if (open.length === 1) return open[0]!.ticketId;
  const product = open.filter((o) => isProductNeedsYouDetail(o.detail));
  if (product.length === 1) return product[0]!.ticketId;
  if (
    focusTicketId &&
    product.some((o) => o.ticketId === focusTicketId)
  ) {
    return focusTicketId;
  }
  return undefined;
}

/**
 * Resume without a Judge call when the short reply and local jobs agree on one ticket.
 */
export function localResumeJudgment(input: {
  text: string;
  open: OpenWait[];
  focusTicketId?: string;
}): HumanReplyJudgment | null {
  if (!looksLikeNeedsYouAnswer(input.text)) return null;
  const ticketId = unambiguousNeedsYouTicket(
    input.open,
    input.text,
    input.focusTicketId,
  );
  if (!ticketId) return null;
  return {
    action: "resume_coding",
    ticketId,
    note: input.text.trim().slice(0, 500),
    reason: "local:memory",
  };
}

/** Compact job memory for the Judge or manager — no model call. */
export function formatLocalJobMemory(
  jobs: JobRecord[],
  open: OpenWait[],
): string {
  const latest = latestByTicketId(jobs);
  const lines: string[] = [];
  for (const item of open) {
    const job = latest.get(item.ticketId);
    const decision = decisionOnly(item.detail).replace(/\s+/g, " ").slice(0, 500);
    lines.push(
      [
        `WAITING ${item.ticketId}`,
        job?.status,
        job?.summary,
        decision,
      ]
        .filter(Boolean)
        .join(" | "),
    );
  }
  for (const job of latest.values()) {
    if (!job.ticketId) continue;
    if (open.some((o) => o.ticketId === job.ticketId)) continue;
    lines.push(
      `${job.ticketId} ${job.status} ${(job.summary || job.detail || "").replace(/\s+/g, " ").slice(0, 120)}`,
    );
  }
  return lines.join("\n") || "(no local jobs)";
}

/** Prefer product waits for short answers; else focus; else first open. */
export function pickNeedsYouTicketForAnswer(
  open: JobRecord[],
  focusTicketId?: string,
): string | undefined {
  if (open.length === 0) return undefined;
  if (open.length === 1) return open[0]!.ticketId;
  const product = open.find((o) => isProductNeedsYouDetail(o.detail));
  if (product?.ticketId) return product.ticketId;
  if (focusTicketId && open.some((o) => o.ticketId === focusTicketId)) {
    return focusTicketId;
  }
  return open[0]?.ticketId;
}
