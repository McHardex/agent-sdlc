/**
 * Spend meter: every finished Cloud Agent run (start, follow-up, steer, retry)
 * goes into the budget exactly once — billed cents when Cursor reports them,
 * else run minutes × CLOUD_AGENT_COST_PER_MINUTE_USD.
 */
import {
  recordVendorSpend,
  resolveSpendUsd,
  type UsageCost,
} from "./budget.ts";
import {
  loadCloudAgentLedger,
  saveCloudAgentLedger,
  ticketForAgentFromLedger,
  type MeteredRunRow,
} from "./cloudAgentLedger.ts";
import { recordJournal } from "./journal.ts";
import { log } from "./log.ts";
import type { JobRecord, MemoryPort } from "./ports.ts";

const API = "https://api.cursor.com/v1";
const LIVE_STATUSES = new Set(["CREATING", "RUNNING", "PENDING", "QUEUED"]);

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

type ApiAgent = { id: string; name?: string; updatedAt?: string };
type ApiRun = {
  id: string;
  agentId?: string;
  status?: string;
  createdAt?: string;
  updatedAt?: string;
  durationMs?: number;
};

export type MeterResult = {
  metered: number;
  addedUsd: number;
  skipped?: string;
};

let inFlight: Promise<MeterResult> | null = null;

function ticketFromAgentName(name: string | undefined): string | undefined {
  const m = name?.match(/^\s*([\w.-]+\/[\w.-]+#\d+|GH-\d+)\s*:/i);
  return m?.[1];
}

function ticketFromJobs(jobs: JobRecord[], agentId: string): string | undefined {
  for (let i = jobs.length - 1; i >= 0; i--) {
    const job = jobs[i]!;
    if (job.ticketId && job.agentId === agentId) return job.ticketId;
  }
  return undefined;
}

/**
 * Meter terminal runs finished since the ledger's `meterSince` (set on first use).
 * Serialized in-process so the cron and the coder loop never double-count.
 */
export async function meterCloudAgentRuns(input: {
  memory?: MemoryPort;
  apiKey?: string;
  fetchImpl?: FetchLike;
  sinceIso?: string;
} = {}): Promise<MeterResult> {
  if (inFlight) await inFlight.catch(() => undefined);
  inFlight = meterOnce(input);
  try {
    return await inFlight;
  } finally {
    inFlight = null;
  }
}

async function meterOnce(input: {
  memory?: MemoryPort;
  apiKey?: string;
  fetchImpl?: FetchLike;
  sinceIso?: string;
}): Promise<MeterResult> {
  const apiKey = (input.apiKey ?? process.env.CLOUD_AGENT_CODER_API_KEY ?? "").trim();
  if (!apiKey) return { metered: 0, addedUsd: 0, skipped: "no-api-key" };
  if (process.env.VITEST === "true" && !input.fetchImpl) {
    return { metered: 0, addedUsd: 0, skipped: "vitest" };
  }
  const fetchImpl: FetchLike = input.fetchImpl ?? ((u, i) => fetch(u, i));
  const auth = `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}`;
  const get = async <T>(p: string): Promise<T> => {
    const res = await fetchImpl(`${API}${p}`, {
      headers: { Authorization: auth, Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`GET ${p} → ${res.status}`);
    return (await res.json()) as T;
  };

  const now = new Date();
  const ledger = await loadCloudAgentLedger();
  if (!ledger.meterSince) {
    ledger.meterSince = input.sinceIso ?? now.toISOString();
    await saveCloudAgentLedger(ledger);
    log.info("spend", "Spend meter started — earlier runs are not backfilled", {
      since: ledger.meterSince,
    });
  }
  const sinceIso = input.sinceIso ?? ledger.meterSince;

  const agents: ApiAgent[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const q = new URLSearchParams({ limit: "100", includeArchived: "true" });
    if (cursor) q.set("cursor", cursor);
    const body = await get<{ items?: ApiAgent[]; nextCursor?: string }>(
      `/agents?${q}`,
    );
    const items = body.items ?? [];
    agents.push(...items.filter((a) => (a.updatedAt ?? "") >= sinceIso));
    const oldest = items.at(-1)?.updatedAt ?? "";
    if (!body.nextCursor || (oldest && oldest < sinceIso)) break;
    cursor = body.nextCursor;
  }

  const seen = new Set(ledger.runs.map((r) => r.runId));
  const jobs = input.memory ? await input.memory.listJobs() : [];
  const fresh: MeteredRunRow[] = [];

  for (const agent of agents) {
    let runs: ApiRun[];
    try {
      runs =
        (await get<{ items?: ApiRun[] }>(
          `/agents/${encodeURIComponent(agent.id)}/runs?limit=100`,
        )).items ?? [];
    } catch (error) {
      log.warn("spend", "Could not list runs for agent", {
        agentId: agent.id,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    const ticketId =
      ticketForAgentFromLedger(ledger, agent.id) ??
      ticketFromJobs(jobs, agent.id) ??
      ticketFromAgentName(agent.name);

    for (const run of runs) {
      const status = (run.status ?? "").toUpperCase();
      if (!run.id || seen.has(run.id) || LIVE_STATUSES.has(status)) continue;
      const finishedAt = run.updatedAt ?? run.createdAt ?? now.toISOString();
      if (finishedAt < sinceIso) continue;

      let cost: UsageCost | undefined;
      try {
        const usage = await get<{ cost?: UsageCost }>(
          `/agents/${encodeURIComponent(agent.id)}/usage?runId=${encodeURIComponent(run.id)}`,
        );
        cost = usage.cost;
      } catch {
        // minutes fallback below
      }
      const durationMs =
        run.durationMs ??
        Math.max(0, Date.parse(finishedAt) - Date.parse(run.createdAt ?? finishedAt));
      const spend = resolveSpendUsd({ ...(cost ? { cost } : {}), durationMs });
      if (!spend) {
        seen.add(run.id);
        continue;
      }
      fresh.push({
        runId: run.id,
        agentId: agent.id,
        ...(ticketId ? { ticketId } : {}),
        status,
        durationMs,
        usd: spend.amountUsd,
        source: spend.source,
        finishedAt,
      });
      seen.add(run.id);
    }
  }

  if (fresh.length === 0) return { metered: 0, addedUsd: 0 };

  ledger.runs.push(...fresh);
  await saveCloudAgentLedger(ledger);
  let addedUsd = 0;
  for (const row of fresh) {
    await recordVendorSpend({
      vendor: "cursor",
      amountUsd: row.usd,
      ...(row.ticketId ? { ticketId: row.ticketId } : {}),
      at: row.finishedAt,
    });
    await recordJournal({
      kind: "coder_run",
      ...(row.ticketId ? { ticketId: row.ticketId } : {}),
      stage: "coding",
      at: row.finishedAt,
      fields: {
        usd: row.usd,
        minutes: Number((row.durationMs / 60_000).toFixed(2)),
        source: row.source,
        status: row.status,
      },
    });
    addedUsd += row.usd;
  }
  log.info("spend", "Metered Cloud Agent runs", {
    runs: fresh.length,
    usd: Number(addedUsd.toFixed(4)),
    estimated: fresh.filter((r) => r.source === "minutes_estimate").length,
  });
  return { metered: fresh.length, addedUsd: Number(addedUsd.toFixed(4)) };
}
