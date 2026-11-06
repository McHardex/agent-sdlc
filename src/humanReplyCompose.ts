/**
 * Prose for human-reply loops. Judge only chooses the route (no free text),
 * so the manager owns what we say back on Telegram/Slack.
 */

const THREAD_MARK = "## Thread";

/** Original decision text without any prior back-and-forth. */
export function decisionOnly(detail: string): string {
  const idx = detail.indexOf(THREAD_MARK);
  return (idx >= 0 ? detail.slice(0, idx) : detail).trim();
}

/** Append one human↔manager turn onto the needs_you detail. */
export function appendThreadTurn(
  detail: string,
  human: string,
  manager: string,
): string {
  const base = decisionOnly(detail);
  const prior = detail.includes(THREAD_MARK)
    ? detail.slice(detail.indexOf(THREAD_MARK) + THREAD_MARK.length).trim()
    : "";
  const turn = [
    `Human: ${human.trim()}`,
    `Manager: ${manager.trim()}`,
  ].join("\n");
  return [base, "", THREAD_MARK, prior, turn].filter(Boolean).join("\n").trim();
}

/**
 * When the human asks something back: answer from ticket facts only,
 * admit gaps, and restate the open decision (never echo their question as the ask).
 */
export function composeHumanQuestionReply(input: {
  humanText: string;
  detail: string;
}): string {
  const decision = decisionOnly(input.detail);
  return [
    `You asked: ${input.humanText.trim()}`,
    "",
    "From the open ticket I only have this pending decision:",
    decision || "(no detail on file)",
    "",
    "I don’t invent product facts that aren’t there (CTA copy, brand rules, etc.).",
    "Send the decision in one message — tap a button and/or type any missing facts together.",
  ].join("\n");
}

/** Unclear reply — restate the decision; do not paste their words back as the question. */
export function composeStillNeedsYouReply(detail: string): string {
  const decision = decisionOnly(detail);
  return [
    "I still need a usable answer to proceed.",
    "",
    decision,
    "",
    "Tap a button, or type the answer (add any extra context in the same message).",
  ].join("\n");
}
