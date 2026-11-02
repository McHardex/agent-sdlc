/**
 * Understand free-form brief chat BEFORE any fixed router (Jev / regex lists).
 * Operator asks are dynamic — interpret intent, then the manager acts.
 */
import { z } from "zod";
import { canUseCheapLlm, cheapObject } from "./cheapLlm.ts";
import type { BriefThreadTurn } from "./briefThread.ts";
import type { LastBriefItem } from "./lastBrief.ts";
import { log } from "./log.ts";

export const BriefChatUnderstandingSchema = z.object({
  /** One-line paraphrase of what the human wants. */
  understanding: z.string(),
  intent: z.enum([
    "status",
    "answer",
    "continue_pr",
    "clarify",
    "ignore",
  ]),
  ticketId: z.string().optional(),
  /** Ready-to-send Telegram reply when intent is answer. */
  reply: z.string().optional(),
  /** Coder follow-up instruction when intent is continue_pr. */
  coderInstruction: z.string().optional(),
});

export type BriefChatUnderstanding = z.infer<typeof BriefChatUnderstandingSchema>;

const SYSTEM = [
  "You are the Software Factory operator assistant.",
  "First understand the human's message in your own words, then choose an intent.",
  "Asks are open-ended — do not assume a fixed menu of questions.",
  "",
  "intents:",
  "- status: factory pulse (anything running, what's next, progress) — manager will send live status; reply optional",
  "- answer: explain / discuss a brief or PR item; write a clear phone-friendly reply",
  "- continue_pr: they want the coder to change the PR from chat (mocks, fix tests, keep working, refactor) — set coderInstruction",
  "- clarify: need which ticket/PR when several exist and it is ambiguous",
  "- ignore: thanks/noise with no ask",
  "",
  "Rules:",
  "- Prefer hintedTicketId / recent chat focus when they say “it/this/that/the PR”.",
  "- Cannot close/merge/approve PRs — if they ask that, intent=answer and say so in reply.",
  "- For answer: reply must address their actual ask using brief + GitHub + factory facts; short, scannable, no HTML/markdown headings.",
  "- For continue_pr: coderInstruction is the concrete task for the coding agent.",
  "- For status: still fill understanding; manager supplies live job list.",
].join("\n");

export async function understandBriefChat(input: {
  text: string;
  items: LastBriefItem[];
  priorTurns?: BriefThreadTurn[];
  factoryLive?: string;
  hintedTicketId?: string;
}): Promise<BriefChatUnderstanding> {
  if (!canUseCheapLlm()) {
    return heuristicUnderstand(input);
  }

  const thread =
    input.priorTurns && input.priorTurns.length > 0
      ? input.priorTurns
          .slice(-8)
          .map((t) => `${t.role === "human" ? "Human" : "Assistant"}: ${t.text}`)
          .join("\n")
      : "(none)";

  const catalog = input.items
    .slice(0, 40)
    .map((item) => {
      const bits = [
        item.ticketId,
        item.section,
        item.rank != null ? `#${item.rank}` : null,
        item.status,
        item.summary,
        item.prUrl,
      ].filter(Boolean);
      return `- ${bits.join(" · ")}`;
    })
    .join("\n");

  try {
    const object = await cheapObject({
      system: SYSTEM,
      schema: BriefChatUnderstandingSchema,
      user: [
        `Human message: ${input.text.trim()}`,
        input.hintedTicketId
          ? `Hinted focus ticket: ${input.hintedTicketId}`
          : "Hinted focus ticket: (none)",
        "",
        "Brief items:",
        catalog || "(empty)",
        "",
        "Factory live:",
        input.factoryLive?.trim() || "(none)",
        "",
        "Recent chat:",
        thread,
      ].join("\n"),
    });

    log.info("brief-chat", "Understood free-form ask", {
      intent: object.intent,
      ticket: object.ticketId ?? input.hintedTicketId ?? null,
      understanding: object.understanding.slice(0, 160),
    });
    return object;
  } catch (error) {
    log.warn("brief-chat", "Understand failed — heuristic fallback", {
      err: error instanceof Error ? error.message : String(error),
    });
    return heuristicUnderstand(input);
  }
}

/** Offline / no-key fallback — better than silent ignore. */
function heuristicUnderstand(input: {
  text: string;
  items: LastBriefItem[];
  hintedTicketId?: string;
}): BriefChatUnderstanding {
  const t = input.text.toLowerCase();
  if (
    /\b(?:running|status|what(?:'s| is)?\s+next|progress|update)\b/i.test(t)
  ) {
    return {
      understanding: "Asking for factory status",
      intent: "status",
    };
  }
  if (
    /\b(keep working|continue|mock|refactor|implement|add tests|fix)\b/i.test(
      t,
    )
  ) {
    return {
      understanding: "Wants coding changes on a PR",
      intent: "continue_pr",
      ticketId: input.hintedTicketId,
      coderInstruction: input.text.trim(),
    };
  }
  if (input.hintedTicketId || input.items.length === 1) {
    const ticketId = input.hintedTicketId ?? input.items[0]?.ticketId;
    return {
      understanding: "Question about a brief item",
      intent: "answer",
      ticketId,
      reply: undefined,
    };
  }
  return {
    understanding: "Ambiguous which brief item",
    intent: "clarify",
  };
}
