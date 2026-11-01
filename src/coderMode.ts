/**
 * Coder mode (plan vs agent) helpers — keep the original ticket when Jev asks
 * the human, and honor Implement / Plan answers on resume.
 */

import type { CoderRunMode } from "./jev.ts";

const MODE_MARK = "## Mode";
const SETTLED_MARK = "## Mode settled";

export const DEFAULT_MODE_QUESTION =
  "How should we approach this ticket — explore/plan first, or implement now? Add any missing constraints.";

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
 * Pull the original ticket body out of a Mode/Grill ask detail.
 * Returns null when no Ticket: section is present.
 */
export function extractTicketFromAsk(detail: string): string | null {
  const match = detail.match(
    /(?:^|\n)Ticket:\s*\n([\s\S]+?)(?=\n##\s|\n## Thread|$)/i,
  );
  const ticket = match?.[1]?.trim();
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
