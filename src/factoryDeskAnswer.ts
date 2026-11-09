/**
 * Manager LLM answers for factory-wide / needs_you clarifier questions.
 * Always grounded in injected local facts — never a canned template body.
 */
import { z } from "zod";
import { managerLlmObject } from "./managerLlm.ts";
import { log } from "./log.ts";

const AnswerSchema = z.object({
  reply: z.string(),
});

function vitestBypass(): boolean {
  return (
    process.env.VITEST === "true" &&
    process.env.AGENT_SDLC_FORCE_FACTORY_DESK !== "1"
  );
}

/** Strip Telegram HTML so the model sees plain factory board facts. */
export function plainStatusFacts(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/?(?:b|strong|i|em|code|a|u|s)[^>]*>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Answer a factory / status / spend question from live facts only.
 */
export async function answerFactoryQuestion(input: {
  question: string;
  factoryLive: string;
  spendFacts: string;
  stackFacts?: string;
  statusFacts?: string;
  draftReply?: string;
}): Promise<string> {
  const draft = input.draftReply?.trim();
  if (vitestBypass()) {
    return (
      draft ||
      [
        "Factory desk (test fallback):",
        input.factoryLive.slice(0, 400),
        input.spendFacts.slice(0, 200),
        `You asked: ${input.question.trim()}`,
      ]
        .filter(Boolean)
        .join("\n")
    );
  }

  try {
    const object = await managerLlmObject({
      system: [
        "You are the Software Factory manager chatting on Telegram — same voice as Cursor chat.",
        "Answer ONLY from the live facts below (running/queued/needs_you, spend, stacks, status snapshot).",
        "Be specific: ticket ids, $ amounts, PR links when present. Never invent.",
        "1–3 short natural sentences. No HTML. No markdown # headings. No Answer/Status/Next/Do/Note labels.",
        "One ticket unless they asked about several. If they must act, end with one imperative sentence.",
        "Total under ~280 characters. Return JSON { reply }.",
      ].join("\n"),
      schema: AnswerSchema,
      user: [
        `Human: ${input.question.trim()}`,
        "",
        "Factory live:",
        input.factoryLive.trim() || "(none)",
        "",
        "Spend ledger:",
        input.spendFacts.trim() || "(none)",
        "",
        "Stack facts:",
        input.stackFacts?.trim() || "(none)",
        "",
        "Status snapshot (plain text):",
        input.statusFacts?.trim() || "(none)",
        draft ? `\nDraft to refine (keep numbers/facts accurate):\n${draft}` : "",
      ].join("\n"),
    });
    return object.reply.trim() || draft || "I could not compose an answer from the live facts.";
  } catch (error) {
    log.warn("factory-desk", "Factory answer LLM failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return (
      draft ||
      [
        "Manager LLM unavailable — raw facts:",
        input.factoryLive.slice(0, 500),
        input.spendFacts.slice(0, 240),
      ].join("\n")
    );
  }
}

/**
 * Clarify an open needs_you using ticket + decision facts (not a fixed template).
 */
export async function answerNeedsYouClarification(input: {
  question: string;
  ticketId: string;
  decision: string;
  ticketFacts?: string;
  factoryLive?: string;
  spendFacts?: string;
}): Promise<string> {
  if (vitestBypass()) {
    return [
      `About ${input.ticketId}:`,
      input.ticketFacts?.slice(0, 280) || null,
      "",
      `Open decision: ${input.decision}`,
      "",
      `You asked: ${input.question.trim()}`,
      "I only answer from facts on file — send the decision (button and/or typed) when ready.",
    ]
      .filter((x) => x != null)
      .join("\n");
  }

  try {
    const object = await managerLlmObject({
      system: [
        "You are clarifying an open needs_you in Telegram chat voice.",
        "Answer from ticket facts + the pending ask only. Do not invent product facts.",
        "1–2 short sentences: what is still open, then what to reply. No section labels.",
        "Total under ~220 characters. One ticket only. Return JSON { reply }.",
      ].join("\n"),
      schema: AnswerSchema,
      user: [
        `Ticket: ${input.ticketId}`,
        `Pending decision:\n${input.decision}`,
        "",
        `Human asked: ${input.question.trim()}`,
        "",
        "Ticket inquiry facts:",
        input.ticketFacts?.trim() || "(none)",
        "",
        "Factory live:",
        input.factoryLive?.trim() || "(none)",
        "",
        "Spend:",
        input.spendFacts?.trim() || "(none)",
      ].join("\n"),
    });
    return (
      object.reply.trim() ||
      `Open decision on ${input.ticketId}: ${input.decision}`
    );
  } catch (error) {
    log.warn("factory-desk", "needs_you clarifier LLM failed", {
      ticket: input.ticketId,
      error: error instanceof Error ? error.message : String(error),
    });
    return [
      `About ${input.ticketId}, from facts on file:`,
      input.ticketFacts?.slice(0, 400) || "(thin ticket facts)",
      "",
      `Still needed: ${input.decision}`,
    ].join("\n");
  }
}
