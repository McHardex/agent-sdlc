/**
 * Ticket grill helpers — async refinement before the expensive coder.
 * Judge only chooses clear vs ask; the manager owns the question text.
 */

const GRILL_MARK = "## Grill";
const SETTLED_MARK = "## Grill settled";

/** Skip grill when the human already answered or we already settled. */
export function shouldSkipGrill(text: string): boolean {
  return (
    /##\s*Human answer\b/i.test(text) ||
    new RegExp(SETTLED_MARK.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").test(
      text,
    )
  );
}

/**
 * Pick one material question from the ticket.
 * Prefer an explicit "?" sentence; otherwise a short generic grill prompt.
 */
export function extractGrillQuestion(text: string): string {
  const cleaned = text.replace(/\r\n/g, "\n").trim();
  const sentences = cleaned.split(/(?<=[?])\s+/);
  for (const part of sentences) {
    const line = part.trim();
    if (!line.includes("?")) continue;
    // Skip URL query strings pretending to be questions.
    if (/https?:\/\/\S+\?/i.test(line) && !/\?\s*$/.test(line)) continue;
    const q = line.replace(/\s+/g, " ").slice(0, 280);
    if (q.length >= 8) return q.endsWith("?") ? q : `${q}?`;
  }
  return "What's the one product decision I must not invent before coding this? (Or reply clear to proceed as written.)";
}

/** Format needs_you detail for a grill turn. */
export function formatGrillAsk(question: string, ticketPreview: string): string {
  return [
    GRILL_MARK,
    question.trim(),
    "",
    "Ticket:",
    ticketPreview.replace(/\s+/g, " ").slice(0, 240),
  ].join("\n");
}

export function grillSettledMarker(): string {
  return SETTLED_MARK;
}
