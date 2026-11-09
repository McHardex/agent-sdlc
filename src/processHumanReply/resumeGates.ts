import type { JobRecord, MemoryPort, NotifierPort } from "../ports.ts";
import { buildNeedsYouNotify } from "../needsYouNotify.ts";
import { needsYouChoices } from "../needsYouChoices.ts";
import {
  currentGrillRound,
  formatGrillRoundAsk,
  MAX_GRILL_ROUNDS,
  produceGrillRound,
} from "../mattGrilling.ts";
import {
  formatWayfinderAsk,
  produceWayfinderRound,
} from "../mattWayfinder.ts";
import { decisionOnly } from "../humanReplyCompose.ts";
import { ticketOneLiner } from "../needsYouAsk.ts";
import { carryBrief } from "./shared.ts";

export async function tryGrillOrWayfinderContinue(input: {
  eventId: string;
  ticketId: string;
  repoUrl: string;
  baseTask: string;
  conversation: string;
  priorDetail: string;
  priorWasGrill: boolean;
  priorWasWayfinder: boolean;
  jobs: JobRecord[];
  prior?: { ticketId: string; detail: string; repoUrl?: string };
  job?: JobRecord;
  memory: MemoryPort;
  notifier: NotifierPort;
}): Promise<{ status: string; detail: string } | null> {
  const {
    eventId,
    ticketId,
    repoUrl,
    baseTask,
    conversation,
    priorDetail,
    priorWasGrill,
    priorWasWayfinder,
    prior,
    job,
    memory,
    notifier,
  } = input;

  if (priorWasGrill) {
    const doneRounds = currentGrillRound(priorDetail);
    const nextRound = Math.max(1, doneRounds) + 1;
    if (nextRound <= MAX_GRILL_ROUNDS) {
      const round = await produceGrillRound({
        ticketText: baseTask,
        conversation,
        round: nextRound,
      });
      if (!round.frontierEmpty && round.roundMarkdown.trim()) {
        const ask = formatGrillRoundAsk({
          round: nextRound,
          roundMarkdown: round.roundMarkdown,
          decisionsSoFar: round.decisionsSoFar,
          ticketPreview: ticketOneLiner(baseTask),
        });
        // Persist full conversation for the next round; ping only the new ask
        // so Telegram never shows round-1 chrome or collapsed meta text.
        const detail = [conversation, "", ask].join("\n");
        await memory.saveJob({
          eventId,
          status: "needs_you",
          detail,
          createdAt: new Date().toISOString(),
          ticketId,
          repoUrl,
          ...carryBrief(prior ?? job),
        });
        const ping = buildNeedsYouNotify({
          ticketId,
          ask,
          taskPreview: ticketOneLiner(baseTask),
          repoUrl,
        });
        await notifier.notify({
          title: `Grill round ${nextRound}`,
          body: ping.body,
          bodyIsHtml: true,
          ticketId,
          choices: ping.choices ?? needsYouChoices(ask),
        });
        return { status: "grill_continue", detail: ticketId };
      }
    }
  }

  if (priorWasWayfinder) {
    const map = await produceWayfinderRound({
      ticketText: baseTask,
      conversation,
    });
    if (!map.mapClear) {
      const detail = [
        conversation,
        "",
        formatWayfinderAsk({
          mapMarkdown: map.mapMarkdown.trim() || "Still need decisions.",
          ticketPreview: ticketOneLiner(baseTask),
        }),
      ].join("\n");
      await memory.saveJob({
        eventId,
        status: "needs_you",
        detail,
        createdAt: new Date().toISOString(),
        ticketId,
        repoUrl,
        ...carryBrief(prior ?? job),
      });
      const ping = buildNeedsYouNotify({
        ticketId,
        ask: decisionOnly(detail),
        taskPreview: ticketOneLiner(baseTask),
        repoUrl,
      });
      await notifier.notify({
        title: "Wayfinder — more decisions",
        body: ping.body,
        bodyIsHtml: true,
        ticketId,
        choices: needsYouChoices(decisionOnly(detail)),
      });
      return { status: "wayfinder_continue", detail: ticketId };
    }
  }

  return null;
}
