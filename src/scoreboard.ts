/**
 * Daily scoreboard from the journal: throughput, where time goes, and waste.
 */
import {
  FACTORY_STAGES,
  readJournal,
  type FactoryStage,
  type JournalEvent,
} from "./journal.ts";

export type StageStat = {
  stage: FactoryStage;
  entered: number;
  waitMs: number;
  failures: number;
};

export type Scoreboard = {
  sinceIso: string;
  ticketsStarted: number;
  ticketsFinished: number;
  medianTimeToPrMs: number | null;
  needsYouStops: number;
  agentsPerTicket: number | null;
  costUsd: number;
  costPerFinishedUsd: number | null;
  stages: StageStat[];
  bottleneck: { stage: FactoryStage; reason: "wait" | "failures" } | null;
  waste: {
    extraAgents: number;
    ticketsWithoutPr: number;
    unfinishedCostUsd: number;
  };
};

function num(event: JournalEvent, key: string): number {
  const value = event.fields[key];
  return typeof value === "number" ? value : 0;
}

export async function buildScoreboard(input?: {
  days?: number;
  nowMs?: number;
}): Promise<Scoreboard> {
  const days = input?.days ?? 1;
  const now = input?.nowMs ?? Date.now();
  const sinceIso = new Date(now - days * 24 * 60 * 60 * 1000).toISOString();
  const events = await readJournal(sinceIso);

  const byTicket = new Map<string, JournalEvent[]>();
  for (const event of events) {
    if (!event.ticketId) continue;
    const rows = byTicket.get(event.ticketId) ?? [];
    rows.push(event);
    byTicket.set(event.ticketId, rows);
  }

  const stats = new Map<FactoryStage, StageStat>(
    FACTORY_STAGES.map((stage) => [stage, { stage, entered: 0, waitMs: 0, failures: 0 }]),
  );
  const timeToPr: number[] = [];
  let started = 0;
  let finished = 0;
  let needsYouStops = 0;
  let agentStarts = 0;
  let extraAgents = 0;
  let ticketsWithAgent = 0;
  let ticketsWithoutPr = 0;
  let costUsd = 0;
  let unfinishedCostUsd = 0;

  for (const rows of byTicket.values()) {
    rows.sort((a, b) => a.at.localeCompare(b.at));
    const statuses = rows
      .filter((e) => e.kind === "job_status")
      .map((e) => String(e.fields.status ?? ""));
    if (statuses.some((s) => s === "running" || s === "queued")) started++;
    const openedAt = rows.find(
      (e) => e.kind === "job_status" && e.fields.status === "pr_opened",
    )?.at;
    if (openedAt || statuses.includes("pr_closed")) finished++;
    if (openedAt) {
      timeToPr.push(Date.parse(openedAt) - Date.parse(rows[0]!.at));
    }
    needsYouStops += statuses.filter((s) => s === "needs_you").length;

    const starts = rows.filter((e) => e.kind === "coder_start");
    if (starts.length > 0) ticketsWithAgent++;
    agentStarts += starts.length;
    extraAgents += Math.max(0, starts.length - 1);
    const ticketCost = rows
      .filter((e) => e.kind === "coder_run")
      .reduce((sum, e) => sum + num(e, "usd"), 0);
    costUsd += ticketCost;
    if (!openedAt && !statuses.includes("pr_closed")) {
      if (starts.length > 0) ticketsWithoutPr++;
      unfinishedCostUsd += ticketCost;
    }

    let open: { stage: FactoryStage; at: number } | undefined;
    for (const event of rows) {
      if (event.kind === "error") {
        const stage = event.stage ?? open?.stage;
        if (stage) stats.get(stage)!.failures++;
      }
      // Only a job changing status moves the ticket between stages.
      if (event.kind !== "job_status") continue;
      if (!event.stage || event.stage === open?.stage) continue;
      const at = Date.parse(event.at);
      if (open) stats.get(open.stage)!.waitMs += Math.max(0, at - open.at);
      stats.get(event.stage)!.entered++;
      open = { stage: event.stage, at };
    }
    if (open) {
      stats.get(open.stage)!.waitMs += Math.max(0, now - open.at);
    }
  }

  const stages = FACTORY_STAGES.map((stage) => stats.get(stage)!);
  const busiest = [...stages].sort(
    (a, b) => b.waitMs - a.waitMs || b.failures - a.failures,
  )[0];
  const bottleneck =
    busiest && (busiest.waitMs > 0 || busiest.failures > 0)
      ? {
          stage: busiest.stage,
          reason: (busiest.failures > 0 && busiest.waitMs === 0
            ? "failures"
            : "wait") as "wait" | "failures",
        }
      : null;

  timeToPr.sort((a, b) => a - b);
  const medianTimeToPrMs =
    timeToPr.length === 0
      ? null
      : timeToPr[Math.floor((timeToPr.length - 1) / 2)]!;

  return {
    sinceIso,
    ticketsStarted: started,
    ticketsFinished: finished,
    medianTimeToPrMs,
    needsYouStops,
    agentsPerTicket:
      ticketsWithAgent === 0
        ? null
        : Number((agentStarts / ticketsWithAgent).toFixed(2)),
    costUsd: Number(costUsd.toFixed(4)),
    costPerFinishedUsd:
      finished === 0 ? null : Number((costUsd / finished).toFixed(4)),
    stages,
    bottleneck,
    waste: {
      extraAgents,
      ticketsWithoutPr,
      unfinishedCostUsd: Number(unfinishedCostUsd.toFixed(4)),
    },
  };
}
