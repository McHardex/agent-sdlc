/**
 * Telegram / notifier chat — cheap Manager LLM with live factory context.
 * One turn: understand the human, answer from facts. No regex routing.
 */
import { z } from "zod";
import { managerLlmObject } from "./managerLlm.ts";
import type { BriefThreadTurn } from "./briefThread.ts";
import type { LastBriefItem } from "./lastBrief.ts";
import { log } from "./log.ts";

export const BriefChatUnderstandingSchema = z.object({
  /** One-line paraphrase of what the human wants. */
  understanding: z.string(),
  /**
   * What to do after answering.
   * - reply: just send the reply (default for Q&A, status, merge help, …)
   * - continue_pr: also push work to the coding agent
   * - ignore: noise / thanks — short ack ok
   */
  action: z.enum(["reply", "continue_pr", "ignore"]).default("reply"),
  /** Ticket focus when clear from message or chat. */
  ticketId: z.string().optional(),
  /** Message to send the human — always fill for reply / continue_pr. */
  reply: z.string(),
  /** Concrete coder instruction when action is continue_pr. */
  coderInstruction: z.string().optional(),
});

export type BriefChatUnderstanding = z.infer<typeof BriefChatUnderstandingSchema>;

/** @deprecated Use `action` — kept so older tests/mocks still type-check via intent alias. */
export type BriefChatIntent =
  | "status"
  | "answer"
  | "continue_pr"
  | "clarify"
  | "ignore"
  | "merge_guide";

const SYSTEM = [
  "You are the Software Factory operator assistant chatting with the human on Telegram.",
  "This is a normal chat: they ask or decide; you answer using the context below.",
  "Understand their message in plain language — never match keywords or menus.",
  "",
  "You have saved context: brief cards, factory live (running/queued/needs_you), stack facts (layers, PRs, what is mergeable / left).",
  "Use that context to answer. If something is missing, say what you know and what you do not.",
  "",
  "Rules:",
  "- Always write a phone-friendly reply that directly addresses what they asked.",
  "- Short paragraphs or tight bullets; no HTML; no markdown headings; no code fences unless showing a CLI command they need.",
  "- Prefer hintedTicketId / recent chat when they say it/this/that/the PR.",
  "- You cannot close, merge, approve, or delete PRs for them. If they ask how to merge a stack, explain from stack facts (ready tip, Merge stack / gh stack merge) and say you will not merge for them.",
  "- If they want the coder to keep working or change a PR, action=continue_pr, set ticketId + coderInstruction, and still write a short reply confirming what you will push.",
  "- If the message is only thanks/noise with no ask, action=ignore and a one-line reply.",
  "- Otherwise action=reply.",
  "- Return JSON only matching the schema.",
].join("\n");

export async function understandBriefChat(input: {
  text: string;
  items: LastBriefItem[];
  priorTurns?: BriefThreadTurn[];
  factoryLive?: string;
  stackFacts?: string;
  hintedTicketId?: string;
}): Promise<BriefChatUnderstanding> {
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
        item.agentUrl,
      ].filter(Boolean);
      return `- ${bits.join(" · ")}`;
    })
    .join("\n");

  const object = await managerLlmObject({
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
      "Stack facts (merge readiness / layers left):",
      input.stackFacts?.trim() || "(none)",
      "",
      "Recent chat:",
      thread,
    ].join("\n"),
  });

  const normalized: BriefChatUnderstanding = {
    ...object,
    action: object.action ?? "reply",
    reply: object.reply?.trim() || object.understanding,
  };

  log.info("brief-chat", "Understood free-form ask", {
    action: normalized.action,
    ticket: normalized.ticketId ?? input.hintedTicketId ?? null,
    understanding: normalized.understanding.slice(0, 160),
  });
  return normalized;
}
