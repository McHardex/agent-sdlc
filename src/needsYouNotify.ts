/**
 * Needs_you notifier ping — question + situation + links, phone-scannable.
 */
import type { NotifyChoice } from "./ports.ts";
import { decisionOnly } from "./humanReplyCompose.ts";
import { needsYouChoices } from "./needsYouChoices.ts";
import {
  buildDecisionContext,
  resolveNeedsYouAsk,
  cleanNotifyProse,
} from "./needsYouAsk.ts";
import { ticketIssueUrl } from "./humanBrief.ts";
import {
  blocks,
  bold,
  bullet,
  code,
  esc,
  italic,
  labeledUrl,
  link,
  quote,
  section,
} from "./telegramFormat.ts";

export function buildNeedsYouNotify(input: {
  ticketId?: string;
  ask: string;
  /** Broader task / title / issue body for situation context. */
  taskPreview?: string;
  /** Optional precomputed plain-English situation. */
  context?: string;
  /** Short ticket title when known. */
  summary?: string;
  agentUrl?: string;
  prUrl?: string;
  issueUrl?: string;
  repoUrl?: string;
}): {
  title: string;
  body: string;
  bodyIsHtml: true;
  choices: NotifyChoice[];
  ticketId?: string;
} {
  const rawAsk = decisionOnly(input.ask).trim() || input.ask.trim();
  const question = resolveNeedsYouAsk(rawAsk);

  const contextSource =
    input.context?.trim() ||
    buildDecisionContext(
      [input.taskPreview, input.ask, input.summary].filter(Boolean).join("\n\n"),
    );
  const context = cleanNotifyProse(contextSource).slice(0, 420);
  const summary = input.summary?.trim()
    ? cleanNotifyProse(input.summary).slice(0, 120)
    : undefined;

  const issueUrl =
    input.issueUrl?.trim() ||
    (input.ticketId
      ? ticketIssueUrl(input.ticketId, input.repoUrl)
      : undefined);

  const meta: string[] = [];
  if (issueUrl) {
    meta.push(
      bullet(
        input.ticketId
          ? link(input.ticketId, issueUrl)
          : labeledUrl(issueUrl),
      ),
    );
  }
  if (input.prUrl) meta.push(bullet(labeledUrl(input.prUrl)));
  if (input.agentUrl) {
    meta.push(bullet(link("Cloud coding agent", input.agentUrl)));
  }

  // Hierarchy: id → question → title → situation → links → how to reply.
  const body = blocks(
    input.ticketId ? code(input.ticketId) : null,
    bold(question),
    summary &&
      summary.toLowerCase() !== question.toLowerCase() &&
      !question.toLowerCase().includes(summary.toLowerCase().slice(0, 40))
      ? italic(summary)
      : null,
    context &&
      context.toLowerCase() !== question.toLowerCase() &&
      (!summary || context.toLowerCase() !== summary.toLowerCase())
      ? blocks(section("What's this about"), quote(context))
      : null,
    meta.length ? meta.join("\n") : null,
    esc("Tap a choice below, or type the answer in one message."),
  );

  return {
    title: input.ticketId
      ? `Decision · ${input.ticketId}`
      : "Decision needed",
    body,
    bodyIsHtml: true,
    choices: needsYouChoices(question),
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
  };
}
