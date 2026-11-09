/**
 * Daily improvement cycle. Plain code collects the evidence and scores it.
 * One proposal a day, three a week. A rejected id does not return.
 * Skill changes are intentionally not proposed here.
 */
import type { JournalEvent } from "./journal.ts";
import { messageSignals } from "./messageJournal.ts";
import type { Proposal } from "./proposals.ts";
import type { Scoreboard } from "./scoreboard.ts";

export type CycleFacts = {
  healthFailed: string[];
  extraAgents: number;
  ticketsWithoutPr: number;
  bottleneckStage: string | null;
  bottleneckWaitMs: number;
  strongModelPicks: number;
  errorCounts: { kind: string; count: number }[];
  unansweredAlerts: number;
  droppedAlerts: number;
};

export type CycleDraft = {
  id: string;
  title: string;
  evidence: string;
  score: number;
};

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const SCORE_BAR = 2;

export function cycleFacts(input: {
  board: Pick<Scoreboard, "waste" | "bottleneck">;
  events: JournalEvent[];
  healthFailed?: string[];
}): CycleFacts {
  const errors = new Map<string, number>();
  let strongModelPicks = 0;
  for (const event of input.events) {
    if (event.kind === "error") {
      const kind = String(event.fields.reason || event.fields.status || "error");
      errors.set(kind, (errors.get(kind) ?? 0) + 1);
    }
    if (event.kind === "coder_model") {
      const band = String(event.fields.band || "");
      const modelId = String(event.fields.modelId || "");
      if (band === "strong" || /opus/i.test(modelId)) strongModelPicks++;
    }
  }
  const messages = messageSignals(input.events);
  return {
    healthFailed: input.healthFailed ?? [],
    extraAgents: input.board.waste.extraAgents,
    ticketsWithoutPr: input.board.waste.ticketsWithoutPr,
    bottleneckStage: input.board.bottleneck?.stage ?? null,
    bottleneckWaitMs: 0,
    strongModelPicks,
    errorCounts: [...errors.entries()].map(([kind, count]) => ({ kind, count })),
    unansweredAlerts: messages.unanswered.length,
    droppedAlerts: messages.dropped,
  };
}

export function withBottleneckWait(facts: CycleFacts, waitMs: number): CycleFacts {
  return { ...facts, bottleneckWaitMs: waitMs };
}

function score(evidence: number, impact: number, risk: number): number {
  return Number(((evidence * impact) / (1 + risk)).toFixed(2));
}

export function draftProposals(facts: CycleFacts, proposals: Proposal[], now: number): CycleDraft[] {
  const drafts: CycleDraft[] = [];
  if (facts.healthFailed.length > 0) {
    const failed = [...facts.healthFailed].sort().join(", ");
    drafts.push({
      id: `health:${failed}`,
      title: `Health check is red: ${failed}`,
      evidence: `The latest health check failed on ${failed}.`,
      score: score(Math.max(facts.healthFailed.length, 2), 3, 1),
    });
  }
  if (facts.extraAgents >= 2) {
    drafts.push({
      id: `waste:extra-agents:${facts.extraAgents}`,
      title: `${facts.extraAgents} extra agents started on tickets that already had one`,
      evidence: `The last 7 days started ${facts.extraAgents} agents beyond the first one on a ticket.`,
      score: score(facts.extraAgents, 2, 1),
    });
  }
  if (facts.ticketsWithoutPr >= 2) {
    drafts.push({
      id: `waste:no-pr:${facts.ticketsWithoutPr}`,
      title: `${facts.ticketsWithoutPr} tickets spent an agent and have no pull request`,
      evidence: `Those tickets started coding and never opened a pull request in this window.`,
      score: score(facts.ticketsWithoutPr, 2, 1),
    });
  }
  if (facts.bottleneckStage && facts.bottleneckWaitMs >= 60 * 60 * 1000) {
    const hours = Math.round(facts.bottleneckWaitMs / 3_600_000);
    drafts.push({
      id: `stage:${facts.bottleneckStage}:${hours}`,
      title: `${facts.bottleneckStage} is holding tickets for about ${hours}h`,
      evidence: `That stage has the longest wait in the last 7 days.`,
      score: score(Math.max(hours, 2), 2, 1),
    });
  }
  if (facts.strongModelPicks >= 4) {
    drafts.push({
      id: `routing:strong:${facts.strongModelPicks}`,
      title: `A strong model was picked ${facts.strongModelPicks} times`,
      evidence: `Strong picks are outside the cheap path. Check whether those tickets needed them.`,
      score: score(facts.strongModelPicks, 2, 2),
    });
  }
  if (facts.unansweredAlerts >= 2) {
    drafts.push({
      id: `messages:unanswered:${facts.unansweredAlerts}`,
      title: `${facts.unansweredAlerts} alerts got no reply`,
      evidence: `Those tickets were pinged on Telegram and nothing came back in this window.`,
      score: score(facts.unansweredAlerts, 2, 1),
    });
  }
  if (facts.droppedAlerts >= 2) {
    drafts.push({
      id: `messages:dropped:${facts.droppedAlerts}`,
      title: `${facts.droppedAlerts} Telegram alerts did not send`,
      evidence: `The bot tried to deliver them and Telegram did not accept the send.`,
      score: score(facts.droppedAlerts, 2, 1),
    });
  }
  for (const error of facts.errorCounts) {
    if (error.count < 3) continue;
    drafts.push({
      id: `error:${error.kind}:${error.count}`,
      title: `${error.kind} happened ${error.count} times`,
      evidence: `The same error kind repeated in the last 7 days.`,
      score: score(error.count, 2, 1),
    });
  }
  for (const proposal of proposals) {
    if (proposal.status !== "agreed" || !proposal.verdictAt) continue;
    if (now - Date.parse(proposal.verdictAt) < WEEK_MS) continue;
    if (!stillTrue(proposal.id, facts)) continue;
    drafts.push({
      id: `review:${proposal.id}`,
      title: `Check whether “${proposal.title}” helped`,
      evidence: `Agreed on ${proposal.verdictAt.slice(0, 10)}. The evidence it targeted is still in this window. Revert it if it did not help.`,
      score: score(2, 2, 1),
    });
  }
  return drafts.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

function stillTrue(id: string, facts: CycleFacts): boolean {
  if (id.startsWith("health:")) return facts.healthFailed.length > 0;
  if (id.startsWith("waste:extra-agents:")) return facts.extraAgents >= 2;
  if (id.startsWith("waste:no-pr:")) return facts.ticketsWithoutPr >= 2;
  if (id.startsWith("stage:")) return facts.bottleneckWaitMs >= 60 * 60 * 1000;
  if (id.startsWith("routing:strong:")) return facts.strongModelPicks >= 4;
  if (id.startsWith("error:")) return facts.errorCounts.some((error) => error.count >= 3);
  if (id.startsWith("messages:unanswered:")) return facts.unansweredAlerts >= 2;
  if (id.startsWith("messages:dropped:")) return facts.droppedAlerts >= 2;
  return false;
}

export function planImprovement(input: {
  now: number;
  facts: CycleFacts;
  proposals: Proposal[];
}): { add?: CycleDraft; held: string } {
  const open = input.proposals.find((proposal) => proposal.status === "open");
  if (open) return { held: "one decision is already open" };
  const today = new Date(input.now).toISOString().slice(0, 10);
  const proposedToday = input.proposals.some(
    (proposal) => proposal.at.slice(0, 10) === today && proposal.status !== "rejected",
  );
  if (proposedToday) return { held: "already proposed one today" };
  const weekCount = input.proposals.filter(
    (proposal) =>
      proposal.status !== "rejected" &&
      input.now - Date.parse(proposal.at) < WEEK_MS,
  ).length;
  if (weekCount >= 3) return { held: "three decisions already this week" };

  for (const draft of draftProposals(input.facts, input.proposals, input.now)) {
    if (draft.score < SCORE_BAR) continue;
    const existing = input.proposals.find((proposal) => proposal.id === draft.id);
    if (existing) continue;
    return { add: draft, held: "ready" };
  }
  return { held: "nothing cleared the bar" };
}
