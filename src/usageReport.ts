/**
 * Usage tab payload: journal + budget + proposals.
 * Numbers come only from recorded events. Empty means "not measured yet".
 */
import { getSpendBreakdown } from "./budget.ts";
import { runtimeEnv } from "./workspacePaths.ts";
import { readJournal, type JournalEvent } from "./journal.ts";
import { listProposals, type Proposal } from "./proposals.ts";
import type { RadarHeadline } from "./radar.ts";
import { loadRadar } from "./radarState.ts";
import { buildScoreboard, type Scoreboard, type StageStat } from "./scoreboard.ts";

export type UsageModelRow = {
  modelId: string;
  calls: number;
  usd: number;
};

export type UsageDay = {
  day: string;
  calls: number;
  costUsd: number;
  finished: number;
};

export type UsageFact = {
  at: string;
  kind: string;
  ticketId: string;
  stage: string;
  usd: number;
  minutes: number;
  status: string;
  modelId: string;
  reason: string;
};

export type UsageReport = {
  days: number;
  sinceIso: string;
  tiles: {
    calls: number;
    avgMinutes: number | null;
    costUsd: number;
    monthCursorUsd: number;
    monthTypesafeUsd: number;
    cheapestShare: number | null;
  };
  modelMix: UsageModelRow[];
  byTicket: { ticketId: string; usd: number; runs: number }[];
  byReason: { reason: string; count: number }[];
  /** Jev's coder-model choices. Empty until a ticket is coded after this was recorded. */
  routing: { modelId: string; band: string; reason: string; count: number }[];
  tools: { name: string; calls: number; errors: number; costUsd: number }[];
  outcomes: {
    ticketsStarted: number;
    ticketsFinished: number;
    medianTimeToPrMs: number | null;
    needsYouStops: number;
    costPerFinishedUsd: number | null;
    agentsPerTicket: number | null;
  };
  stages: StageStat[];
  bottleneck: Scoreboard["bottleneck"];
  waste: Scoreboard["waste"];
  trend: UsageDay[];
  /** Recent journal rows the page filters when you select a mark. */
  facts: UsageFact[];
  proposals: Proposal[];
  /** Headlines from the last radar read in this environment. */
  radar: RadarHeadline[];
  /** Which data set these numbers came from. Dev and production never share it. */
  runtimeEnv: "dev" | "production";
};

const CHEAP_MODEL = /composer|flash|haiku|mini|nano/i;

function num(event: JournalEvent, key: string): number {
  const value = event.fields[key];
  return typeof value === "number" ? value : 0;
}

function str(event: JournalEvent, key: string): string {
  const value = event.fields[key];
  return typeof value === "string" ? value : "";
}

export async function buildUsageReport(days = 7): Promise<UsageReport> {
  const window = Math.min(30, Math.max(1, days));
  const board = await buildScoreboard({ days: window });
  const events = await readJournal(board.sinceIso);
  const spend = await getSpendBreakdown();
  const proposals = await listProposals();
  const radar = await loadRadar();

  const runs = events.filter((e) => e.kind === "coder_run");
  const starts = events.filter((e) => e.kind === "coder_start");
  const minutes = runs.map((e) => num(e, "minutes")).filter((n) => n > 0);
  const costUsd = runs.reduce((sum, e) => sum + num(e, "usd"), 0);

  const modelByTicket = new Map<string, string>();
  for (const event of events) {
    const modelId = str(event, "modelId");
    if (event.ticketId && modelId) modelByTicket.set(event.ticketId, modelId);
  }

  const mix = new Map<string, UsageModelRow>();
  let cheapCalls = 0;
  let modeledCalls = 0;
  for (const event of [...runs, ...starts]) {
    const modelId =
      str(event, "modelId") ||
      (event.ticketId ? modelByTicket.get(event.ticketId) : "") ||
      "";
    if (!modelId) continue;
    if (event.kind === "coder_start") {
      modeledCalls++;
      if (CHEAP_MODEL.test(modelId)) cheapCalls++;
      const row = mix.get(modelId) ?? { modelId, calls: 0, usd: 0 };
      row.calls++;
      mix.set(modelId, row);
    } else if (modelId && mix.has(modelId)) {
      mix.get(modelId)!.usd += num(event, "usd");
    } else if (modelId) {
      const row = mix.get(modelId) ?? { modelId, calls: 0, usd: 0 };
      row.usd += num(event, "usd");
      mix.set(modelId, row);
    }
  }

  const byTicket = new Map<string, { ticketId: string; usd: number; runs: number }>();
  for (const event of runs) {
    if (!event.ticketId) continue;
    const row = byTicket.get(event.ticketId) ?? {
      ticketId: event.ticketId,
      usd: 0,
      runs: 0,
    };
    row.usd += num(event, "usd");
    row.runs++;
    byTicket.set(event.ticketId, row);
  }
  for (const ticket of spend.tickets) {
    if (byTicket.has(ticket.ticketId)) continue;
    const usd = ticket.cursorUsd + ticket.typesafeUsd;
    if (usd > 0) {
      byTicket.set(ticket.ticketId, { ticketId: ticket.ticketId, usd, runs: 0 });
    }
  }

  const reasons = new Map<string, number>();
  for (const event of starts) {
    const reason = str(event, "reason") || "start";
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }

  const startedTickets = new Set(starts.map((e) => e.ticketId).filter((id): id is string => Boolean(id)));
  const routes = new Map<string, { modelId: string; band: string; reason: string; count: number }>();
  for (const event of events) {
    if (event.kind !== "coder_model") continue;
    const modelId = str(event, "modelId") || "account default";
    const reason = str(event, "reason") || "pick";
    const band = str(event, "band");
    const key = `${modelId}\n${reason}`;
    const row = routes.get(key) ?? { modelId, band, reason, count: 0 };
    row.count++;
    routes.set(key, row);
    if (event.ticketId && startedTickets.has(event.ticketId)) continue;
    const mixRow = mix.get(modelId) ?? { modelId, calls: 0, usd: 0 };
    mixRow.calls++;
    mix.set(modelId, mixRow);
  }

  const agentErrors = runs.filter((e) => /ERROR|FAILED|CANCELLED/i.test(str(e, "status"))).length;
  const tools = [
    {
      name: "Cloud Agents",
      calls: runs.length,
      errors: agentErrors,
      costUsd: Number(costUsd.toFixed(4)),
    },
    {
      name: "Judge",
      calls: events.filter((e) => e.kind === "judge_call").length,
      errors: events.filter((e) => e.kind === "judge_error").length,
      costUsd: spend.typesafeMonthUsd,
    },
  ];

  const trend: UsageDay[] = [];
  const today = new Date();
  for (let ago = window - 1; ago >= 0; ago--) {
    const day = new Date(today.getTime() - ago * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const onDay = events.filter((e) => e.at.slice(0, 10) === day);
    trend.push({
      day,
      calls: onDay.filter((e) => e.kind === "coder_run").length,
      costUsd: Number(
        onDay
          .filter((e) => e.kind === "coder_run")
          .reduce((sum, e) => sum + num(e, "usd"), 0)
          .toFixed(4),
      ),
      finished: onDay.filter(
        (e) => e.kind === "job_status" && e.fields.status === "pr_opened",
      ).length,
    });
  }

  return {
    days: window,
    sinceIso: board.sinceIso,
    tiles: {
      calls: runs.length,
      avgMinutes:
        minutes.length === 0
          ? null
          : Number((minutes.reduce((a, b) => a + b, 0) / minutes.length).toFixed(1)),
      costUsd: Number(costUsd.toFixed(4)),
      monthCursorUsd: spend.cursorMonthUsd,
      monthTypesafeUsd: spend.typesafeMonthUsd,
      cheapestShare:
        modeledCalls === 0 ? null : Number((cheapCalls / modeledCalls).toFixed(3)),
    },
    modelMix: [...mix.values()].sort((a, b) => b.calls - a.calls || b.usd - a.usd),
    byTicket: [...byTicket.values()]
      .map((row) => ({ ...row, usd: Number(row.usd.toFixed(4)) }))
      .sort((a, b) => b.usd - a.usd)
      .slice(0, 12),
    byReason: [...reasons.entries()].map(([reason, count]) => ({ reason, count })),
    routing: [...routes.values()].sort((a, b) => b.count - a.count || a.modelId.localeCompare(b.modelId)),
    tools,
    outcomes: {
      ticketsStarted: board.ticketsStarted,
      ticketsFinished: board.ticketsFinished,
      medianTimeToPrMs: board.medianTimeToPrMs,
      needsYouStops: board.needsYouStops,
      costPerFinishedUsd: board.costPerFinishedUsd,
      agentsPerTicket: board.agentsPerTicket,
    },
    stages: board.stages,
    bottleneck: board.bottleneck,
    waste: board.waste,
    trend,
    runtimeEnv: runtimeEnv(),
    facts: events.slice(-300).map((event) => ({
      at: event.at,
      kind: event.kind,
      ticketId: event.ticketId ?? "",
      stage: event.stage ?? "",
      usd: num(event, "usd"),
      minutes: num(event, "minutes"),
      status: str(event, "status"),
      modelId: str(event, "modelId"),
      reason: str(event, "reason") || str(event, "text"),
    })),
    proposals,
    radar,
  };
}
