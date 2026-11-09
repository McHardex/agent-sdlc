/**
 * Notifier manager desk — cheap Manager LLM with live factory context.
 * One turn: classify the human ask, draft a reply. Routing happens in briefFollowUp.
 */
import { z } from "zod";
import { managerLlmObject } from "./managerLlm.ts";
import type { BriefThreadTurn } from "./briefThread.ts";
import type { LastBriefItem } from "./lastBrief.ts";
import { log } from "./log.ts";

const BriefChatActionSchema = z.enum([
  "overview_status",
  "ticket_question",
  "coding_instruction",
  "ask_which_ticket",
  "answer_needs_you",
  "pickup_ticket",
  "prioritize_ticket",
  "close_pr",
  "comment_pr",
  "run_intake",
  "unarchive_ticket",
  "orient_ticket",
  /** Find + attach an existing GitHub PR to this ticket (do not ask human to paste URL). */
  "sync_pr",
  "ignore",
  /** @deprecated normalized to ticket_question */
  "reply",
  /** @deprecated normalized to coding_instruction */
  "continue_pr",
]);

export const BriefChatUnderstandingSchema = z.object({
  /** One-line paraphrase of what the human wants. */
  understanding: z.string(),
  /**
   * What the desk should do — see SYSTEM for action meanings.
   */
  action: BriefChatActionSchema.default("ticket_question"),
  /** Ticket focus when clear from message or chat. */
  ticketId: z.string().optional(),
  /** Message to send the human — always fill except when ask_which_ticket / answer_needs_you. */
  reply: z.string(),
  /** Concrete coder instruction when action is coding_instruction. */
  coderInstruction: z.string().optional(),
  /** Comment body when action is comment_pr. */
  prComment: z.string().optional(),
  /** Candidate tickets when action is ask_which_ticket (optional hint). */
  candidateTicketIds: z.array(z.string()).optional(),
});

export type BriefChatUnderstanding = z.infer<typeof BriefChatUnderstandingSchema> & {
  action:
    | "overview_status"
    | "ticket_question"
    | "coding_instruction"
    | "ask_which_ticket"
    | "answer_needs_you"
    | "pickup_ticket"
    | "prioritize_ticket"
    | "close_pr"
    | "comment_pr"
    | "run_intake"
    | "unarchive_ticket"
    | "orient_ticket"
    | "sync_pr"
    | "ignore";
};

/** @deprecated Use `action` — kept so older tests/mocks still type-check via intent alias. */
export type BriefChatIntent =
  | "status"
  | "answer"
  | "continue_pr"
  | "clarify"
  | "ignore"
  | "merge_guide";

const SYSTEM = [
  "You are the Software Factory manager chatting with the human on Telegram.",
  "North star: this chat should feel like talking to Cursor here — natural, concise, helpful. Not a form, not a status dashboard.",
  "Understand plain language. Never keyword-match menus.",
  "",
  "You have live context: brief cards, factory live, spend, stacks, ticket inquiry facts, open needs_you.",
  "Use real ticket ids / $ / PR links from that context. Never invent. If unknown, say what you know in one short line.",
  "",
  "Reply style:",
  "- 1–3 short sentences. One ticket unless they asked about several.",
  "- Write naturally (no Answer/Status/Next/Do/Note section labels).",
  "- If they must do something, make that the last sentence, imperative.",
  "- Prefer acting (via the action field) then confirming — never ask them to paste a PR URL you can look up.",
  "",
  "Actions (pick exactly one):",
  "- overview_status — factory pulse / spend / greetings that want status.",
  "- ticket_question — ask about a ticket/PR/work/fact, or ? about an open decision. Draft the reply. NOT coding_instruction.",
  "- coding_instruction — change work on an existing ticket/PR that is already coding or has a PR. Set ticketId + coderInstruction.",
  "- pickup_ticket — claim a labeled ticket that is NOT already needs_you waiting on them. Set ticketId.",
  "- prioritize_ticket — put a ticket ahead. Set ticketId.",
  "- close_pr — close (not merge) the ticket's PR. Set ticketId.",
  "- comment_pr — comment on the ticket's PR. Set ticketId + prComment.",
  "- sync_pr — they say a PR already exists / update the job / link it / retrieve it / why isn't it in review. Set ticketId. Factory will look up the open PR — do not ask them to paste the URL.",
  "- run_intake — force Ticket Intake now.",
  "- unarchive_ticket — restore archived job. Set ticketId.",
  "- orient_ticket — plain-English explain + links. Set ticketId.",
  "- ask_which_ticket — several tickets could apply and focus is unclear.",
  "- answer_needs_you — they are resolving an open needs_you: answering Grill/Decision/Orient/Wayfinder, accepting recommended answers (yes/ok/1 yes 2 yes), giving product direction that answers the wait, saying they fixed billing/auth/setup, or asking to retry/continue that ticket.",
  "- ignore — thanks/noise only.",
  "",
  "Critical routing:",
  "- If open needs_you is Grill/Decision/Orient/Wayfinder and their message answers it (including short product notes like \"bad css\", \"yes\", \"use X\", numbered yeses), that is answer_needs_you — NEVER coding_instruction until Grill is settled.",
  "- Short yes/no/ok/retry with multiple needs_you: prefer the Grill/Decision ticket over Setup blocked unless they named the billing/setup ticket.",
  "- Side questions (? / why / what / how / spend / status) stay ticket_question or overview_status even when needs_you is open.",
  "- Setup/billing fixed or \"retry\" / \"topped up\" / \"fixed now\" on a blocked ticket → answer_needs_you.",
  "- \"PR already exists\" / \"update cos a pr exists\" / \"retrieve it\" / \"why not in review\" → sync_pr (not ticket_question that tells them to paste a link).",
  "- You MAY close or comment on a PR. You MUST NOT merge, approve, or delete PRs.",
  "- Return JSON only matching the schema.",
].join("\n");

const RUN_ACTIONS = new Set<BriefChatUnderstanding["action"]>([
  "overview_status",
  "ticket_question",
  "coding_instruction",
  "ask_which_ticket",
  "answer_needs_you",
  "pickup_ticket",
  "prioritize_ticket",
  "close_pr",
  "comment_pr",
  "run_intake",
  "unarchive_ticket",
  "orient_ticket",
  "sync_pr",
  "ignore",
]);

export function normalizeBriefChatAction(
  action: z.infer<typeof BriefChatActionSchema> | undefined,
): BriefChatUnderstanding["action"] {
  if (action === "continue_pr") return "coding_instruction";
  if (action === "reply") return "ticket_question";
  if (action && RUN_ACTIONS.has(action as BriefChatUnderstanding["action"])) {
    return action as BriefChatUnderstanding["action"];
  }
  return "ticket_question";
}

export async function understandBriefChat(input: {
  text: string;
  items: LastBriefItem[];
  priorTurns?: BriefThreadTurn[];
  factoryLive?: string;
  stackFacts?: string;
  ticketFacts?: string;
  spendFacts?: string;
  openNeedsYou?: string;
  hintedTicketId?: string;
  candidateTicketIds?: string[];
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
      input.candidateTicketIds?.length
        ? `Ambiguous candidates: ${input.candidateTicketIds.join(", ")}`
        : "Ambiguous candidates: (none)",
      "",
      "Open needs_you (pending human decisions):",
      input.openNeedsYou?.trim() || "(none)",
      "",
      "Brief items:",
      catalog || "(empty)",
      "",
      "Factory live:",
      input.factoryLive?.trim() || "(none)",
      "",
      "Spend ledger (recorded Cursor + Judge USD):",
      input.spendFacts?.trim() || "(none)",
      "",
      "Stack facts (merge readiness / layers left):",
      input.stackFacts?.trim() || "(none)",
      "",
      "Ticket inquiry facts (read-only sidecar; may be empty):",
      input.ticketFacts?.trim() || "(none)",
      "",
      "Recent chat:",
      thread,
    ].join("\n"),
  });

  const normalized: BriefChatUnderstanding = {
    ...object,
    action: normalizeBriefChatAction(object.action),
    reply: object.reply?.trim() || object.understanding,
  };

  log.info("brief-chat", "Understood free-form ask", {
    action: normalized.action,
    ticket: normalized.ticketId ?? input.hintedTicketId ?? null,
    understanding: normalized.understanding.slice(0, 160),
  });
  return normalized;
}
