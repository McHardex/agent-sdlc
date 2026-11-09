/**
 * Manager desk 2A — ask which ticket via NotifierPort choices.
 */
import { appendBriefThread } from "../briefThread.ts";
import { buildWhichTicketNotify } from "../operatorNotify.ts";
import type { NotifierPort } from "../ports.ts";

export async function askWhichTicket(input: {
  text: string;
  ticketIds: string[];
  notifier: NotifierPort;
  draft?: string;
}): Promise<{ status: string; detail?: string }> {
  const ids = [...new Set(input.ticketIds.filter(Boolean))].slice(0, 6);
  if (ids.length === 0) {
    const ping = buildWhichTicketNotify({ ticketIds: [] });
    await input.notifier.notify({
      title: ping.title,
      body: ping.body,
      bodyIsHtml: true,
    });
    return { status: "ask_which_ticket", detail: "none" };
  }

  const ping = buildWhichTicketNotify({
    ticketIds: ids,
    ...(input.draft?.trim() ? { draft: input.draft.trim() } : {}),
  });

  await appendBriefThread({
    pendingTicketPick: ids,
    human: input.text,
    assistant: input.draft?.trim() || `Which ticket? ${ids.join(", ")}`,
  });

  await input.notifier.notify({
    title: ping.title,
    body: ping.body,
    bodyIsHtml: true,
    ...(ping.ticketId ? { ticketId: ping.ticketId } : {}),
    ...(ping.choices?.length ? { choices: ping.choices } : {}),
  });
  return { status: "ask_which_ticket", detail: ids.join(",") };
}

/**
 * Resolve ticket focus for coding / Q&A: use known id, single candidate, or ask-which.
 * Returns either a ticketId or an ask_which_ticket result.
 */
export async function resolveDeskTicketOrAsk(input: {
  text: string;
  ticketId?: string;
  candidates: string[];
  briefTicketIds: string[];
  notifier: NotifierPort;
  draft?: string;
  /** When true, ask-which only if multiple candidates; single auto-picks. */
  allowSinglePick: boolean;
}): Promise<
  | { kind: "ticket"; ticketId: string }
  | { kind: "ask"; result: { status: string; detail?: string } }
> {
  if (input.ticketId) return { kind: "ticket", ticketId: input.ticketId };
  if (input.allowSinglePick && input.candidates.length === 1) {
    return { kind: "ticket", ticketId: input.candidates[0]! };
  }
  if (input.candidates.length > 1 || input.briefTicketIds.length > 1) {
    const result = await askWhichTicket({
      text: input.text,
      ticketIds: input.candidates.length
        ? input.candidates
        : input.briefTicketIds,
      notifier: input.notifier,
      ...(input.draft ? { draft: input.draft } : {}),
    });
    return { kind: "ask", result };
  }
  if (input.candidates.length === 1) {
    return { kind: "ticket", ticketId: input.candidates[0]! };
  }
  const result = await askWhichTicket({
    text: input.text,
    ticketIds: input.briefTicketIds,
    notifier: input.notifier,
    ...(input.draft ? { draft: input.draft } : {}),
  });
  return { kind: "ask", result };
}
