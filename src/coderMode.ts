/**
 * Coder mode (plan vs agent) helpers — keep the original ticket when Jev asks
 * the human, and honor Implement / Plan answers on resume.
 */

import type { CoderRunMode } from "./jev.ts";

const MODE_MARK = "## Mode";
const SETTLED_MARK = "## Mode settled";

/** Casual tone (S16) — plan-vs-implement ask shown to the operator. */
export const DEFAULT_MODE_QUESTION =
  "Plan first, or just code it? Drop any must-know constraints.";

/** Format needs_you detail for a plan-vs-implement ask (full ticket preserved). */
export function formatModeAsk(question: string, ticketText: string): string {
  return [
    MODE_MARK,
    question.trim() || DEFAULT_MODE_QUESTION,
    "",
    "Ticket:",
    ticketText.trim(),
  ].join("\n");
}

export function modeSettledMarker(): string {
  return SETTLED_MARK;
}

export function isModeAsk(detail: string): boolean {
  return new RegExp(
    `^${MODE_MARK.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`,
    "im",
  ).test(detail);
}

/**
 * Manager-owned headings that may follow a Ticket: section on resume.
 * Do NOT stop at ticket markdown like ## Acceptance — those belong in the brief.
 */
const AFTER_TICKET_MARK =
  /\n##\s*(Thread|Human answer|Grill settled|Mode settled)\b/i;

/**
 * Pull the original ticket body out of a Mode/Grill ask detail.
 * Returns null when no Ticket: section is present.
 */
export function extractTicketFromAsk(detail: string): string | null {
  const start = detail.match(/(?:^|\n)Ticket:\s*\n/i);
  if (!start || start.index === undefined) return null;
  const after = detail.slice(start.index + start[0].length);
  const end = after.search(AFTER_TICKET_MARK);
  const ticket = (end >= 0 ? after.slice(0, end) : after).trim();
  return ticket || null;
}

/**
 * Map a human reply (or ## Human answer block) onto plan | agent.
 * Null when the answer does not clearly pick a mode.
 * Never scans the whole ticket body — only the Human answer section, or a
 * short one-line reply (Telegram button / typed answer).
 */
export function coderModeFromHumanAnswer(text: string): CoderRunMode | null {
  const block = text.match(/##\s*Human answer\b\s*\n+([^\n#]+)/i);
  let answer: string;
  if (block) {
    answer = block[1]!.trim().toLowerCase();
  } else {
    const trimmed = text.trim();
    // One-line replies only — multi-line / long text is a ticket, not an answer.
    if (!trimmed || trimmed.length > 80 || /\n/.test(trimmed)) return null;
    answer = trimmed.toLowerCase();
  }
  if (!answer) return null;

  if (
    /^(implement|agent|code|build|ship)\b/.test(answer) ||
    /^implement(\s+now)?$/.test(answer)
  ) {
    return "agent";
  }
  if (/^(plan|explore)\b/.test(answer) || /^plan(\s+first)?$/.test(answer)) {
    return "plan";
  }
  return null;
}

/** True when the human already answered mode (or we marked it settled). */
export function humanAnsweredCoderMode(text: string): boolean {
  return (
    /##\s*Mode settled\b/i.test(text) ||
    (/##\s*Human answer\b/i.test(text) &&
      coderModeFromHumanAnswer(text) !== null)
  );
}
