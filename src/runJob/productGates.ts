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
import { recordSkillPoint, wayfinderPointResult } from "../skillProof.ts";
import { extractDecisionAsk, ticketOneLiner } from "../needsYouAsk.ts";
import { shouldSkipGrill } from "../ticketGrill.ts";
import { formatDecisionAsk } from "../operatorNotify.ts";
import {
  formatOrientAsk,
  produceOrientBrief,
  shouldSkipOrient,
} from "../ticketOrient.ts";

export type ProductGateBlock = {
  detail: string;
};

/** Optional plain-English ticket brief when Judge says the operator needs orientation. */
export async function runTicketOrientGate(input: {
  who: string;
  text: string;
  notifyPriority: "P0" | "P1" | "P2" | undefined;
  judge: JudgePort;
}): Promise<ProductGateBlock | null> {
  if (shouldSkipOrient(input.text)) return null;

  const orient = await input.judge.orientTicket({
    text: input.text,
    priority: input.notifyPriority,
  });
  log.info("job", "Ticket orient gate", {
    ticket: input.who,
    action: orient.action,
    reason: orient.reason,
  });
  if (orient.action !== "orient") return null;

  const brief = await produceOrientBrief({ ticketText: input.text });
  if (!brief.briefMarkdown.trim()) {
    log.info("job", "Orient brief empty — fail open to grill/coding", {
      ticket: input.who,
      summary: brief.summary,
    });
    return null;
  }
  return {
    detail: formatOrientAsk({
      briefMarkdown: brief.briefMarkdown,
      ticketPreview: ticketOneLiner(input.text),
    }),
  };
}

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
  if (round.frontierEmpty || !round.roundMarkdown.trim()) {
    log.info("job", "Grill frontier empty — fail open to coding", {
      ticket: input.who,
      summary: round.summary,
    });
    return null;
  }
  return {
    detail: formatGrillRoundAsk({
      round: 1,
      roundMarkdown: round.roundMarkdown,
      decisionsSoFar: round.decisionsSoFar,
      ticketPreview: ticketOneLiner(input.text),
    }),
  };
}

/** Wayfinder map before spending stacked coder runs. */
export async function runWayfinderGate(input: {
  who: string;
  text: string;
}): Promise<ProductGateBlock | null> {
  if (shouldSkipWayfinder(input.text)) {
    await recordSkillPoint({
      skill: "wayfinder",
      pointId: "map-before-coding",
      ticket: input.who,
      missed: false,
      note: "The map was already settled.",
    });
    return null;
  }

  const map = await produceWayfinderRound({
    ticketText: input.text,
    conversation: input.text,
  });
  const judged = wayfinderPointResult(map.summary, map.mapClear);
  if (judged) {
    await recordSkillPoint({
      skill: "wayfinder",
      pointId: "map-before-coding",
      ticket: input.who,
      missed: judged.missed,
      note: judged.note,
    });
  }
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

/** needs_you from classify — Decision mark (not Grill). */
export function formatClassifyNeedsYouDetail(text: string): string {
  const about = ticketOneLiner(text);
  return formatDecisionAsk(extractDecisionAsk(text), about);
}
