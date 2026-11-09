/**
 * Telegram alerts and replies, stored as plain text.
 * Tokens are stripped. The improvement cycle reads this to see unanswered asks.
 */
import type { JournalEvent } from "./journal.ts";
import { recordJournal } from "./journal.ts";
import { htmlToPlain } from "./telegramFormat.ts";

const SECRET_VALUE =
  /bot\d+:[A-Za-z0-9_-]{10,}|\b(?:sk|ghp|github_pat)_[A-Za-z0-9_]{8,}/g;

const ROUTINE_TITLE = /briefing|digest|morning|improvement|health/i;

export function plainMessage(text: string): string {
  return htmlToPlain(text)
    .replace(SECRET_VALUE, "[secret]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
}

export async function recordMessage(input: {
  direction: "in" | "out";
  text: string;
  title?: string;
  ticketId?: string;
  via?: string;
  delivered?: boolean;
}): Promise<void> {
  const text = plainMessage(input.text);
  const title = input.title ? plainMessage(input.title) : "";
  if (!text && !title) return;
  await recordJournal({
    kind: input.direction === "in" ? "notify_in" : "notify_out",
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
    fields: {
      channel: "telegram",
      ...(title ? { title } : {}),
      ...(text ? { text } : {}),
      ...(input.via ? { via: input.via } : {}),
      ...(input.delivered === undefined ? {} : { delivered: input.delivered }),
    },
  });
}

export function messageSignals(events: JournalEvent[]): {
  unanswered: string[];
  dropped: number;
} {
  const asks = new Map<string, number>();
  const replies = new Map<string, number>();
  let looseReplyAt = 0;
  let dropped = 0;
  for (const event of events) {
    const at = Date.parse(event.at);
    if (event.kind === "notify_out") {
      if (event.fields.delivered === false) {
        dropped++;
        continue;
      }
      if (!event.ticketId || ROUTINE_TITLE.test(String(event.fields.title ?? ""))) continue;
      const prev = asks.get(event.ticketId);
      if (prev === undefined || at < prev) asks.set(event.ticketId, at);
    }
    if (event.kind === "notify_in") {
      if (event.ticketId) {
        const prev = replies.get(event.ticketId) ?? 0;
        if (at > prev) replies.set(event.ticketId, at);
      } else if (at > looseReplyAt) {
        looseReplyAt = at;
      }
    }
  }
  const unanswered = [...asks.entries()]
    .filter(([ticket, askedAt]) => (replies.get(ticket) ?? 0) <= askedAt)
    .map(([ticket]) => ticket);
  if (unanswered.length === 1) {
    const askedAt = asks.get(unanswered[0]!) ?? 0;
    if (looseReplyAt > askedAt) return { unanswered: [], dropped };
  }
  return { unanswered, dropped };
}
