/**
 * Turn a needs_you question into tap-friendly choices for Telegram (and later Slack).
 * A button is only shown when its label is a complete action that fits on one phone key.
 * Typing a reply still works; there is no "type instead" button.
 */
import type { NotifyChoice } from "./ports.ts";

const SKIP: NotifyChoice = {
  label: "Skip this",
  value: "skip",
  kind: "dismiss",
};

/** Phone key width. Longer than this, the label is not a button. */
const BUTTON_LABEL_MAX = 36;

const MAX_ANSWERS = 3;

/** Full label, or nothing. Never a mid-word slice. */
export function buttonLabel(label: string, max = BUTTON_LABEL_MAX): string | null {
  const t = label.replace(/\s+/g, " ").trim();
  if (!t || t.length > max || /…|\.\.\./.test(t)) return null;
  return t;
}

/** Pull short answer options out of common decision phrasings. */
export function optionLabelsFromDetail(detail: string): string[] {
  const text = detail.replace(/\s+/g, " ").trim();
  if (!text) return [];

  const fromKnown = knownPair(text);
  if (fromKnown.length >= 2) return dedupe(fromKnown).slice(0, MAX_ANSWERS);

  const fromList = commaOrList(text);
  if (fromList.length >= 2) return dedupe(fromList).slice(0, MAX_ANSWERS);

  const fromVs = vsChain(text);
  if (fromVs.length >= 2) return dedupe(fromVs).slice(0, MAX_ANSWERS);

  const fromQuoted = quotedOptions(text);
  if (fromQuoted.length >= 2) return dedupe(fromQuoted).slice(0, MAX_ANSWERS);

  const fromOr = orPair(text);
  if (fromOr.length >= 2) return dedupe(fromOr).slice(0, MAX_ANSWERS);

  return [];
}

/**
 * Buttons for a needs_you ping: up to 3 complete answers, then Skip this.
 * `ticketId` is baked into callback routing by the Telegram adapter.
 */
export function needsYouChoices(detail: string): NotifyChoice[] {
  const answers: NotifyChoice[] = [];
  for (const label of optionLabelsFromDetail(detail)) {
    const shown = buttonLabel(label);
    if (!shown) continue;
    answers.push({ label: shown, value: shown, kind: "answer" });
    if (answers.length >= MAX_ANSWERS) break;
  }
  return [...answers, SKIP];
}

/** Answer buttons only (for keyboard row layout). */
export function answerChoices(detail: string): NotifyChoice[] {
  return needsYouChoices(detail).filter((c) => c.kind === "answer");
}

/** Trailing control: leave this ticket. */
export function controlChoices(): NotifyChoice[] {
  return [SKIP];
}

/** Manager-desk “which ticket?” focus buttons (2A). */
export function ticketPickChoices(ticketIds: string[]): NotifyChoice[] {
  const out: NotifyChoice[] = [];
  for (const id of ticketIds) {
    const shown = buttonLabel(id, 64);
    if (!shown) continue;
    out.push({ label: shown, value: shown, kind: "focus" });
    if (out.length >= 6) break;
  }
  return out;
}

/**
 * When inquiry facts are thin: offer pick-another + coding instruction.
 * PR link stays in the message body (adapters cannot open URLs from choices).
 */
export function thinInquiryChoices(input: {
  otherTicketIds?: string[];
}): NotifyChoice[] {
  return ticketPickChoices(input.otherTicketIds ?? []).slice(0, 3);
}

/** "Buy now, Purchase, or Get started" / "A, B, or C". */
function commaOrList(text: string): string[] {
  const m = text.match(
    /((?:[^,?]+,\s*){1,4}[^,?]+)\s*,?\s+or\s+([^,?]+?)(?:\?|$)/i,
  );
  if (!m) return [];
  const headRaw = m[1]!.split(",").map((s) => s.trim());
  // Drop question preamble on the first segment ("Which CTA label — Buy now").
  if (headRaw[0]) {
    headRaw[0] = headRaw[0]
      .replace(/^.*(?:[:?—–-]|label)\s+/i, "")
      .trim();
  }
  const head = headRaw.map((s) => cleanOption(s)).filter(Boolean);
  const last = cleanOption(m[2]!);
  if (!last) return [];
  const all = [...head, last].filter(
    (s) => s.length > 0 && s.length <= 40 && !looksLikeFiller(s),
  );
  return all.length >= 2 ? all : [];
}

/** "formal vs casual" / "A vs B vs C". */
function vsChain(text: string): string[] {
  const last = text.split(/(?<=[.?!])\s+/).filter(Boolean).at(-1) ?? text;
  const scope = text.length > 180 ? last : text;
  if (!/\bvs\.?\b/i.test(scope)) return [];
  const parts = scope
    .split(/\s+vs\.?\s+/i)
    .map((p) => shortenSegment(p))
    .filter((s) => s.length > 0 && s.length <= 40 && !looksLikeFiller(s));
  return parts.length >= 2 ? parts : [];
}

function shortenSegment(raw: string): string {
  let s = cleanOption(raw.replace(/\?.*$/, ""));
  s = cleanOption(s.replace(/^.*(?:[:?—-]|be|use|pick|choose)\s+/i, ""));
  if (s.length <= 32 && s.split(/\s+/).length <= 4) return s;
  return "";
}

/** Last "X or Y" pair, only when that pair is the question itself. */
function orPair(text: string): string[] {
  const last = text.split(/(?<=[.?!])\s+/).filter(Boolean).at(-1) ?? text;
  if (last.length > 160) return [];
  const matches = [
    ...last.matchAll(
      /\b([A-Za-z][\w+./'-]{0,28})\s+or\s+([A-Za-z][\w+./'-]{0,28})\b/gi,
    ),
  ];
  const hit = matches.at(-1);
  if (!hit) return [];
  const a = cleanOption(hit[1]!);
  const b = cleanOption(hit[2]!);
  if (!a || !b || a.toLowerCase() === b.toLowerCase()) return [];
  if (looksLikeFiller(a) || looksLikeFiller(b)) return [];
  return [a, b];
}

/** Options in quotes: "Buy now" / 'Purchase'. */
function quotedOptions(text: string): string[] {
  const found = [
    ...text.matchAll(/["“]([^"”]{1,40})["”]|'([^']{1,40})'/g),
  ]
    .map((m) => cleanOption(m[1] || m[2] || ""))
    .filter((s) => s.length > 0 && !looksLikeFiller(s));
  return found.length >= 2 ? found : [];
}

/** The sentence that is actually asking, so a long brief cannot invent buttons. */
function questionScope(text: string): string {
  if (text.length <= 220) return text;
  const asked = text.split(/(?<=[.?!])\s+/).find((s) => s.includes("?"));
  return asked && asked.length <= 220 ? asked : "";
}

/** Well-known product pairs we ask in this factory. */
function knownPair(text: string): string[] {
  const lower = questionScope(text).toLowerCase();
  if (!lower) return [];
  const pairs: Array<[RegExp, string[]]> = [
    [/\bimplement\b.*\bplan\b|\bplan\b.*\bimplement\b/i, ["Implement", "Plan"]],
    [/\bagent\b.*\bplan\b|\bplan\b.*\bagent\b/i, ["agent", "plan"]],
    [/\bformal\b.*\bcasual\b|\bcasual\b.*\bformal\b/i, ["formal", "casual"]],
    [/\bblue\b.*\bgreen\b|\bgreen\b.*\bblue\b/i, ["blue", "green"]],
  ];
  for (const [re, opts] of pairs) {
    if (re.test(lower)) return opts;
  }
  return [];
}

function cleanOption(raw: string): string {
  return raw
    .replace(/^[—\-–:\s]+/, "")
    .replace(/[?!.:,;]+$/g, "")
    .replace(/^\(+|\)+$/g, "")
    .trim();
}

function looksLikeFiller(s: string): boolean {
  return /^(which|what|whether|should|we|the|a|an|to|for|on|in|or|vs|versus|and|need|your|decision|input|review)$/i.test(
    s,
  );
}

function dedupe(labels: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const label of labels) {
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label);
  }
  return out;
}
