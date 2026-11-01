/**
 * Turn a needs_you question into tap-friendly choices for Telegram (and later Slack).
 * Always includes Skip. Free-text replies still work when someone needs more context.
 */
import type { NotifyChoice } from "./ports.ts";

const SKIP: NotifyChoice = {
  label: "Skip",
  value: "skip",
  kind: "dismiss",
};

/** Pull short A/B options out of common “blue or green?” phrasings. */
export function optionLabelsFromDetail(detail: string): string[] {
  const text = detail.replace(/\s+/g, " ").trim();
  if (!text) return [];

  // Prefer the last "X or Y" (usually the actual question).
  const matches = [
    ...text.matchAll(
      /\b([A-Za-z][\w+./-]{0,28})\s+or\s+([A-Za-z][\w+./-]{0,28})\b/gi,
    ),
  ];
  const last = matches.at(-1);
  if (!last) return [];

  const a = cleanOption(last[1]!);
  const b = cleanOption(last[2]!);
  if (!a || !b || a.toLowerCase() === b.toLowerCase()) return [];
  if (looksLikeFiller(a) || looksLikeFiller(b)) return [];
  return [a, b];
}

function cleanOption(raw: string): string {
  return raw.replace(/[?!.:,;]+$/g, "").trim();
}

function looksLikeFiller(s: string): boolean {
  return /^(which|what|whether|should|we|the|a|an|to|for|on|in)$/i.test(s);
}

/**
 * Buttons for a needs_you ping: up to 3 answer options + Skip.
 * `ticketId` is baked into callback routing by the Telegram adapter.
 */
export function needsYouChoices(detail: string): NotifyChoice[] {
  const options = optionLabelsFromDetail(detail).slice(0, 3);
  const answers: NotifyChoice[] = options.map((label) => ({
    label,
    value: label.slice(0, 40),
    kind: "answer" as const,
  }));
  return [...answers, SKIP];
}
