/**
 * Deterministic chat routing — do not rely on the Manager LLM alone for
 * high-confidence Telegram turns (yes / retry / PR already exists).
 */
import type { JobRecord } from "./ports.ts";

/** Short accept / retry / numbered yes answers for an open needs_you. */
export function looksLikeNeedsYouAnswer(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 320) return false;
  if (/\?$/.test(t)) return false; // questions stay on the desk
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

export function isProductNeedsYouDetail(detail: string): boolean {
  return /^##\s*(Grill|Decision|Orient|Wayfinder)\b/im.test(detail);
}

export function isSetupBlockedDetail(detail: string): boolean {
  return /^##\s*Setup blocked\b/im.test(detail);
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
