/**
 * Multi-round Matt Pocock grilling — Manager Ask follows the grilling skill playbook.
 * Human answers via NotifierPort; frontier empty → Grill settled → coder.
 */
import { z } from "zod";
import { managerAskObject } from "./managerAsk.ts";
import { skillPlaybookOrEmpty } from "./skillPlaybooks.ts";
import { log } from "./log.ts";

export const MAX_GRILL_ROUNDS = 5;

export const GrillRoundSchema = z.object({
  frontierEmpty: z.boolean(),
  /** Markdown round body (Q1… with recommended answers) when not empty. */
  roundMarkdown: z.string().default(""),
  /** Short gist of decisions settled so far. */
  decisionsSoFar: z.string().default(""),
  summary: z.string(),
});

export type GrillRound = z.infer<typeof GrillRoundSchema>;

const ROUND_MARK = /^##\s*Grill\s+round\s+(\d+)\s*$/im;

export function currentGrillRound(text: string): number {
  let max = 0;
  for (const m of text.matchAll(/##\s*Grill\s+round\s+(\d+)\b/gi)) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return max;
}

export function formatGrillRoundAsk(input: {
  round: number;
  roundMarkdown: string;
  decisionsSoFar?: string;
  ticketPreview: string;
}): string {
  return [
    `## Grill round ${input.round}`,
    "",
    "Answer each question (yes = accept the recommended answer).",
    "Reply in Telegram with your answers, then we continue or start coding.",
    "",
    input.roundMarkdown.trim(),
    "",
    input.decisionsSoFar?.trim()
      ? `### Decisions so far\n${input.decisionsSoFar.trim()}`
      : "",
    "",
    "Ticket:",
    input.ticketPreview.replace(/\s+/g, " ").slice(0, 320),
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Produce the next grilling round (or frontierEmpty).
 * Vitest skips live Ask unless AGENT_SDLC_FORCE_GRILL=1.
 */
export async function produceGrillRound(input: {
  ticketText: string;
  /** Prior grill + human answers accumulated. */
  conversation: string;
  round: number;
}): Promise<GrillRound> {
  if (
    process.env.VITEST === "true" &&
    process.env.AGENT_SDLC_FORCE_GRILL !== "1"
  ) {
    return {
      frontierEmpty: true,
      roundMarkdown: "",
      decisionsSoFar: "",
      summary: "vitest-skip",
    };
  }

  const playbook = skillPlaybookOrEmpty("grilling");
  try {
    const object = await managerAskObject({
      system: [
        "You run Matt Pocock's grilling skill for an async software factory.",
        "The human answers over Telegram between rounds — not live chat.",
        "Follow the playbook: design tree, frontier questions only, recommended answers,",
        "word questions so yes accepts your recommendation. Facts are your job; decisions are the human's.",
        "When the frontier is empty, set frontierEmpty=true and leave roundMarkdown empty.",
        "Otherwise set frontierEmpty=false and put the full round markdown in roundMarkdown.",
        "Return JSON matching the schema.",
        "",
        "PLAYBOOK:",
        playbook.slice(0, 6000) || "(grilling playbook unavailable — use frontier Q + recommended answer format)",
      ].join("\n"),
      schema: GrillRoundSchema,
      user: [
        `Round number to produce: ${input.round}`,
        `Max rounds: ${MAX_GRILL_ROUNDS}`,
        "",
        "Ticket / work to grill:",
        input.ticketText.slice(0, 5000),
        "",
        "Conversation so far (prior rounds + human answers):",
        input.conversation.slice(0, 8000) || "(none yet)",
      ].join("\n"),
    });
    log.info("grill", "Grill round produced", {
      round: input.round,
      frontierEmpty: object.frontierEmpty,
    });
    return {
      frontierEmpty: object.frontierEmpty,
      roundMarkdown: object.roundMarkdown?.trim() ?? "",
      decisionsSoFar: object.decisionsSoFar?.trim() ?? "",
      summary: object.summary?.trim() || "grill-round",
    };
  } catch (error) {
    const err = error instanceof Error ? error.message : String(error);
    log.warn("grill", "Grill Ask unavailable", { err: err.slice(0, 160) });
    // Fail closed into one material question so we still brake.
    return {
      frontierEmpty: false,
      roundMarkdown: [
        "❓ **Q1** - **Product decision**: What is the one product call we must not invent before coding?",
        "",
        "➡️ Proceed with the ticket as written if nothing material is missing.",
      ].join("\n"),
      decisionsSoFar: "",
      summary: `grill-ask-fallback:${err.slice(0, 80)}`,
    };
  }
}

export function grillRoundMark(n: number): string {
  return `## Grill round ${n}`;
}

export { ROUND_MARK };
