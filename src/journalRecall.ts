/**
 * Pull a few journal lines that match a chat question
 * ("what did we do yesterday on luckZone?").
 */
import { readJournal, type JournalEvent } from "./journal.ts";

const TIME = new Set(["yesterday", "today", "week", "last"]);

const STOP = new Set([
  "the",
  "and",
  "for",
  "what",
  "did",
  "we",
  "do",
  "does",
  "how",
  "why",
  "when",
  "with",
  "that",
  "this",
  "from",
  "have",
  "has",
  "was",
  "were",
  "our",
  "you",
  "your",
  "about",
  "just",
  "any",
  "can",
  "please",
]);

export function journalSinceIso(text: string, now = new Date()): string {
  const dayStart = (offsetDays: number) =>
    new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offsetDays),
    ).toISOString();
  if (/\byesterday\b/i.test(text)) return dayStart(-1);
  if (/\btoday\b/i.test(text)) return dayStart(0);
  if (/\blast\s+week\b/i.test(text)) return dayStart(-7);
  return new Date(now.getTime() - 2 * 24 * 60 * 60_000).toISOString();
}

export function journalQueryTokens(text: string): string[] {
  const raw = text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .split(/[^a-z0-9#/+.-]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !STOP.has(w) && !TIME.has(w));
  return [...new Set(raw)].slice(0, 12);
}

export function journalEventBlob(event: JournalEvent): string {
  const fields = Object.entries(event.fields ?? {})
    .map(([k, v]) => `${k} ${v ?? ""}`)
    .join(" ");
  return `${event.kind} ${event.ticketId ?? ""} ${event.stage ?? ""} ${fields}`.toLowerCase();
}

export function scoreJournalEvent(event: JournalEvent, tokens: string[]): number {
  if (tokens.length === 0) return 1;
  const blob = journalEventBlob(event);
  let score = 0;
  for (const token of tokens) {
    if (blob.includes(token.toLowerCase())) score += 1;
  }
  return score;
}

export function formatJournalHit(event: JournalEvent): string {
  const when = event.at.slice(0, 16).replace("T", " ");
  const who = event.ticketId ?? "factory";
  const text = String(
    event.fields.text ?? event.fields.title ?? event.fields.status ?? event.kind,
  )
    .replace(/\s+/g, " ")
    .slice(0, 180);
  return `${when} ${who} ${event.kind}: ${text}`;
}

/** Top matching journal lines for a human question. */
export async function recallJournal(input: {
  query: string;
  limit?: number;
  now?: Date;
}): Promise<string> {
  const since = journalSinceIso(input.query, input.now);
  const tokens = journalQueryTokens(input.query);
  let events: JournalEvent[] = [];
  try {
    events = await readJournal(since);
  } catch {
    return "(journal unavailable)";
  }
  const ranked = events
    .map((event) => ({ event, score: scoreJournalEvent(event, tokens) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.event.at.localeCompare(a.event.at);
    })
    .slice(0, input.limit ?? 12);
  if (ranked.length === 0) {
    return `(no journal hits since ${since.slice(0, 10)})`;
  }
  return ranked.map((row) => formatJournalHit(row.event)).join("\n");
}
