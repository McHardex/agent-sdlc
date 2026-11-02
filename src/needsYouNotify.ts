/**
 * Context-rich needs_you pings so a human can orient among many jobs.
 */
import type { NotifyChoice } from "./ports.ts";
import { decisionOnly } from "./humanReplyCompose.ts";
import { needsYouChoices } from "./needsYouChoices.ts";
import {
  blocks,
  bullet,
  code,
  esc,
  link,
  maybePrLink,
  quote,
  section,
} from "./telegramFormat.ts";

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
  bodyIsHtml: true;
  choices: NotifyChoice[];
  ticketId?: string;
} {
  const ask = decisionOnly(input.ask).trim() || input.ask.trim();
  const parts: string[] = [];

  if (input.ticketId) {
    parts.push(`${section("Ticket")}\n${code(input.ticketId)}`);
  }

  if (
    input.taskPreview?.trim() &&
    input.taskPreview.trim() !== ask
  ) {
    parts.push(
      `${section("Context")}\n${esc(input.taskPreview.replace(/\s+/g, " ").slice(0, 280))}`,
    );
  }

  parts.push(`${section("Need a decision")}\n${quote(ask)}`);

  const meta: string[] = [];
  if (input.prUrl) {
    meta.push(bullet(maybePrLink(input.prUrl)));
  }
  if (input.agentUrl) {
    meta.push(bullet(link("Open cloud agent", input.agentUrl)));
  }
  if (meta.length) {
    parts.push(`${section("Links")}\n${meta.join("\n")}`);
  }

  parts.push(
    `${section("How to reply")}\n${esc("Tap an option below — or Type instead… / just type in chat.")}`,
  );

  return {
    title: "I need a decision from you",
    body: blocks(...parts),
    bodyIsHtml: true,
    choices: needsYouChoices(ask),
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
  };
}
