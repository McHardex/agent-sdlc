/**
 * Wayfinder gate for stacked / multi-decision fog — Manager LLM follows wayfinder skill.
 * Blocks CloudAgentCoderPort until decisions are settled (## Wayfinder settled) or human confirms.
 */
import { z } from "zod";
import { managerLlmObject } from "./managerLlm.ts";
import { skillPlaybookOrEmpty } from "./skillPlaybooks.ts";
import { log } from "./log.ts";

export const WayfinderRoundSchema = z.object({
  /** True when the way is clear — coding may proceed. */
  mapClear: z.boolean(),
  /** Markdown: Destination, Decisions so far, open decision questions. */
  mapMarkdown: z.string().default(""),
  summary: z.string(),
});

export type WayfinderRound = z.infer<typeof WayfinderRoundSchema>;

export function shouldSkipWayfinder(text: string): boolean {
  return /##\s*Wayfinder settled\b/i.test(text);
}

export function wayfinderSettledMarker(): string {
  return "## Wayfinder settled";
}

export function formatWayfinderAsk(input: {
  mapMarkdown: string;
  ticketPreview: string;
}): string {
  return [
    "## Wayfinder",
    "",
    "This work needs a decision map before coding (wayfinder).",
    "Answer the open decisions (yes = accept recommended answer where given).",
    "When the way is clear, reply that the map is clear / settled.",
    "",
    input.mapMarkdown.trim(),
    "",
    "Ticket:",
    input.ticketPreview.replace(/\s+/g, " ").slice(0, 320),
  ].join("\n");
}

export async function produceWayfinderRound(input: {
  ticketText: string;
  conversation: string;
}): Promise<WayfinderRound> {
  if (
    process.env.VITEST === "true" &&
    process.env.AGENT_SDLC_FORCE_WAYFINDER !== "1"
  ) {
    return {
      mapClear: true,
      mapMarkdown: "",
      summary: "vitest-skip",
    };
  }

  const playbook = skillPlaybookOrEmpty("wayfinder");
  try {
    const object = await managerLlmObject({
      system: [
        "You run Matt Pocock's wayfinder skill for an async software factory.",
        "Plan by decision tickets — do not charge at implementation yet.",
        "If the way to the destination is already clear, set mapClear=true.",
        "Otherwise set mapClear=false and put Destination, Notes, Decisions so far,",
        "and open frontier decision questions (with recommended answers) in mapMarkdown.",
        "Human answers over Telegram. Return JSON matching the schema.",
        "",
        "PLAYBOOK:",
        playbook.slice(0, 7000) || "(wayfinder playbook unavailable)",
      ].join("\n"),
      schema: WayfinderRoundSchema,
      user: [
        "Ticket / work:",
        input.ticketText.slice(0, 5000),
        "",
        "Conversation so far:",
        input.conversation.slice(0, 8000) || "(none)",
      ].join("\n"),
    });
    log.info("wayfinder", "Wayfinder round produced", {
      mapClear: object.mapClear,
    });
    return {
      mapClear: object.mapClear,
      mapMarkdown: object.mapMarkdown?.trim() ?? "",
      summary: object.summary?.trim() || "wayfinder",
    };
  } catch (error) {
    const err = error instanceof Error ? error.message : String(error);
    log.warn("wayfinder", "Wayfinder Ask unavailable", {
      err: err.slice(0, 160),
    });
    return {
      mapClear: false,
      mapMarkdown: [
        "## Destination",
        "Clarify the stacked / multi-layer outcome before coding.",
        "",
        "❓ **Q1** - **Layer boundaries**: What is the smallest first shippable slice?",
        "",
        "➡️ Ship the thinnest vertical slice that proves the architecture.",
      ].join("\n"),
      summary: `wayfinder-fallback:${err.slice(0, 80)}`,
    };
  }
}
