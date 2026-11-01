/**
 * Context-rich needs_you pings so a human can orient among many jobs.
 */
import type { NotifyChoice } from "./ports.ts";
import { decisionOnly } from "./humanReplyCompose.ts";
import { needsYouChoices } from "./needsYouChoices.ts";

export function buildNeedsYouNotify(input: {
  ticketId?: string;
  ask: string;
  /** Broader task / title context when different from ask. */
  taskPreview?: string;
  agentUrl?: string;
  prUrl?: string;
}): {
  title: string;
  body: string;
  choices: NotifyChoice[];
  ticketId?: string;
} {
  const ask = decisionOnly(input.ask).trim() || input.ask.trim();
  const lines = [
    input.ticketId ? `Ticket: ${input.ticketId}` : "",
    input.taskPreview &&
    input.taskPreview.trim() &&
    input.taskPreview.trim() !== ask
      ? `Context: ${input.taskPreview.replace(/\s+/g, " ").slice(0, 280)}`
      : "",
    "",
    "Need a decision:",
    ask,
    input.agentUrl ? `\nCloud agent: ${input.agentUrl}` : "",
    input.prUrl ? `PR: ${input.prUrl}` : "",
    "",
    "Tap a button, ask a clarifying question, or type the answer (+ any missing facts).",
  ].filter((line, i, arr) => {
    // Keep single blanks intentional; drop leading empties only.
    if (i === 0 && line === "") return false;
    if (line === "" && arr[i - 1] === "") return false;
    return true;
  });

  return {
    title: "I need a decision from you",
    body: lines.join("\n").trim(),
    choices: needsYouChoices(ask),
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
  };
}
