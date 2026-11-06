import type { JudgePort } from "../judge.ts";
import { log } from "../log.ts";
import {
  formatGrillRoundAsk,
  produceGrillRound,
} from "../mattGrilling.ts";
import {
  formatWayfinderAsk,
  produceWayfinderRound,
  shouldSkipWayfinder,
} from "../mattWayfinder.ts";
import { extractDecisionAsk, ticketOneLiner } from "../needsYouAsk.ts";
import {
  extractGrillQuestion,
  formatGrillAsk,
  shouldSkipGrill,
} from "../ticketGrill.ts";

export type ProductGateBlock = {
  detail: string;
};

/** Layer 1 brake: Matt grilling when Judge says product fog. */
export async function runTicketGrillGate(input: {
  who: string;
  text: string;
  notifyPriority: "P0" | "P1" | "P2" | undefined;
  judge: JudgePort;
}): Promise<ProductGateBlock | null> {
  if (shouldSkipGrill(input.text)) return null;

  const grill = await input.judge.grillTicket({
    text: input.text,
    priority: input.notifyPriority,
  });
  log.info("job", "Ticket grill gate", {
    ticket: input.who,
    action: grill.action,
    reason: grill.reason,
  });
  if (grill.action !== "ask") return null;

  const round = await produceGrillRound({
    ticketText: input.text,
    conversation: input.text,
    round: 1,
  });
  const detail =
    !round.frontierEmpty && round.roundMarkdown.trim()
      ? formatGrillRoundAsk({
          round: 1,
          roundMarkdown: round.roundMarkdown,
          decisionsSoFar: round.decisionsSoFar,
          ticketPreview: ticketOneLiner(input.text),
        })
      : formatGrillAsk(
          extractGrillQuestion(input.text),
          ticketOneLiner(input.text),
        );
  return { detail };
}

/** Wayfinder map before spending stacked coder runs. */
export async function runWayfinderGate(input: {
  who: string;
  text: string;
}): Promise<ProductGateBlock | null> {
  if (shouldSkipWayfinder(input.text)) return null;

  const map = await produceWayfinderRound({
    ticketText: input.text,
    conversation: input.text,
  });
  if (map.mapClear) return null;

  const detail = formatWayfinderAsk({
    mapMarkdown:
      map.mapMarkdown.trim() ||
      "Clarify stacked destination and first decision before coding.",
    ticketPreview: ticketOneLiner(input.text),
  });
  log.info("job", "Wayfinder gate — needs decisions", {
    ticket: input.who,
  });
  return { detail };
}

/** needs_you from classify — formatted ask for the operator. */
export function formatClassifyNeedsYouDetail(text: string): string {
  const question = extractDecisionAsk(text);
  const about = ticketOneLiner(text);
  return formatGrillAsk(question, about);
}
