/**
 * Per-workspace Cloud Agent ledger: which ticket started which agent (agent cap),
 * and which runs were already metered into the budget (spend meter).
 */
import path from "node:path";
import { readJsonFileOrNull, writeJsonAtomic } from "./jsonFile.ts";
import { canaryAgentCap } from "./healthState.ts";
import { recordJournal } from "./journal.ts";
import { noteCodeReviewAgents } from "./skillProof.ts";
import { getActive, workspaceDir } from "./workspace.ts";
import type { SpendSource } from "./budget.ts";
import { log } from "./log.ts";

/** Hard max new Cloud Agents one ticket may create in a rolling window. */
export const MAX_CLOUD_AGENTS_PER_TICKET = Math.max(
  1,
  Number(process.env.MAX_CLOUD_AGENTS_PER_TICKET ?? 1),
);
export const AGENT_CAP_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Setup-blocked retries may intentionally start a new Cloud Agent after waiver. */
export const SETUP_RETRY_FRESH_AGENT_MARK =
  /Operator asked to retry after fixing Cloud Agent setup\/billing\/auth/i;

export function taskRequestsFreshCloudAgent(task: string): boolean {
  return SETUP_RETRY_FRESH_AGENT_MARK.test(task);
}

export type AgentStartReason = "start" | "fresh_follow_up";

export type AgentStartRow = {
  ticketId: string;
  agentId: string;
  reason: AgentStartReason;
  at: string;
  /** Operator said retry past the cap — no longer counts toward it. */
  waived?: boolean;
};

export type MeteredRunRow = {
  runId: string;
  agentId: string;
  ticketId?: string;
  status: string;
  durationMs: number;
  usd: number;
  source: SpendSource;
  finishedAt: string;
};

type LedgerFile = {
  starts: AgentStartRow[];
  runs: MeteredRunRow[];
  /** Runs that finished before this are never metered (no backfill). */
  meterSince?: string;
};

async function ledgerPath(): Promise<string> {
  const { workspaceId } = await getActive();
  return path.join(workspaceDir(workspaceId), "cloud-agent-ledger.json");
}

export async function loadCloudAgentLedger(): Promise<LedgerFile> {
  const data = await readJsonFileOrNull<Partial<LedgerFile>>(await ledgerPath());
  return {
    starts: Array.isArray(data?.starts) ? data!.starts : [],
    runs: Array.isArray(data?.runs) ? data!.runs : [],
    ...(data?.meterSince ? { meterSince: data.meterSince } : {}),
  };
}

export async function saveCloudAgentLedger(data: LedgerFile): Promise<void> {
  const cutoff = Date.now() - 45 * 24 * 60 * 60 * 1000;
  await writeJsonAtomic(await ledgerPath(), {
    starts: data.starts.filter((s) => Date.parse(s.at) >= cutoff),
    runs: data.runs.filter((r) => Date.parse(r.finishedAt) >= cutoff),
    ...(data.meterSince ? { meterSince: data.meterSince } : {}),
  });
}

export class AgentCapError extends Error {
  readonly code = "agent_cap_reached";
  constructor(
    readonly ticketId: string,
    readonly used: number,
    readonly max: number,
  ) {
    super(
      `agent_cap_reached: ${ticketId} already started ${used} Cloud Agents in the last 24h (max ${max})`,
    );
  }
}

export function isAgentCapError(error: unknown): boolean {
  return (
    error instanceof AgentCapError ||
    (error instanceof Error && /agent_cap_reached/.test(error.message))
  );
}

export function agentStartsInWindow(
  starts: AgentStartRow[],
  ticketId: string,
  nowMs = Date.now(),
): AgentStartRow[] {
  return starts.filter(
    (s) =>
      s.ticketId === ticketId &&
      !s.waived &&
      nowMs - Date.parse(s.at) < AGENT_CAP_WINDOW_MS,
  );
}

export const AGENT_CAP_ASK = /already used \d+ Cloud Agents in the last 24h/i;

/** Operator approved going past the cap: earlier starts stop counting. */
export async function waiveCloudAgentCap(ticketId: string): Promise<number> {
  const ledger = await loadCloudAgentLedger();
  let waived = 0;
  for (const s of ledger.starts) {
    if (s.ticketId === ticketId && !s.waived) {
      s.waived = true;
      waived++;
    }
  }
  if (waived > 0) await saveCloudAgentLedger(ledger);
  return waived;
}

/** Throws AgentCapError when this ticket may not create another Cloud Agent. */
export async function assertCanStartCloudAgent(ticketId: string): Promise<void> {
  const ledger = await loadCloudAgentLedger();
  const used = agentStartsInWindow(ledger.starts, ticketId).length;
  const max = (await canaryAgentCap(ticketId)) ?? MAX_CLOUD_AGENTS_PER_TICKET;
  if (used >= max) {
    throw new AgentCapError(ticketId, used, max);
  }
}

/** Most recent agent this ticket started, including waived ones (still the one to reuse). */
export async function latestAgentIdForTicket(
  ticketId: string,
): Promise<string | undefined> {
  const rows = (await loadCloudAgentLedger()).starts.filter(
    (s) => s.ticketId === ticketId,
  );
  return rows.at(-1)?.agentId;
}

async function bindAgentIdOnRunningJob(ticketId: string, agentId: string): Promise<void> {
  const { memory } = await import("./memory.ts");
  const { latestByTicketId } = await import("./jobState.ts");
  const latest = latestByTicketId(await memory.listJobs()).get(ticketId);
  if (!latest || latest.status !== "running" || latest.agentId) return;
  await memory.saveJob({
    eventId: `agent-bind-${ticketId}-${Date.now()}`,
    status: "running",
    detail: latest.detail,
    createdAt: new Date().toISOString(),
    ticketId,
    agentId,
    ...(latest.repoUrl ? { repoUrl: latest.repoUrl } : {}),
    ...(latest.modelId ? { modelId: latest.modelId } : {}),
    ...(latest.agentUrl ? { agentUrl: latest.agentUrl } : {}),
    ...(latest.branch ? { branch: latest.branch } : {}),
    ...(latest.summary ? { summary: latest.summary } : {}),
    ...(latest.blurb ? { blurb: latest.blurb } : {}),
    ...(latest.priority ? { priority: latest.priority } : {}),
  });
}

/** Prefer the caller's agent id; else ledger + on-disk job history for this ticket. */
export async function resolveFollowUpAgentId(input: {
  agentId?: string;
  ticketId?: string;
}): Promise<string | undefined> {
  const trimmed = input.agentId?.trim();
  if (trimmed) return trimmed;
  if (!input.ticketId?.trim()) return undefined;
  const { loadWorkspaceJobRecords, resolveExistingCloudAgentForTicket } =
    await import("./jobArchive.ts");
  return resolveExistingCloudAgentForTicket(
    input.ticketId.trim(),
    await loadWorkspaceJobRecords(),
  );
}

export async function recordCloudAgentStart(row: {
  ticketId: string;
  agentId: string;
  reason: AgentStartReason;
}): Promise<void> {
  const ledger = await loadCloudAgentLedger();
  const dup = ledger.starts.some(
    (s) =>
      s.ticketId === row.ticketId &&
      s.agentId === row.agentId &&
      !s.waived &&
      Date.now() - Date.parse(s.at) < AGENT_CAP_WINDOW_MS,
  );
  if (!dup) {
    ledger.starts.push({ ...row, at: new Date().toISOString() });
    await saveCloudAgentLedger(ledger);
    await recordJournal({
      kind: "coder_start",
      ticketId: row.ticketId,
      stage: "coding",
      fields: { agentId: row.agentId, reason: row.reason },
    });
  }
  try {
    await bindAgentIdOnRunningJob(row.ticketId, row.agentId);
  } catch (error) {
    log.warn("cloud-agent-ledger", "Could not bind agent on running job", {
      ticket: row.ticketId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  const starts = ledger.starts.filter((start) => start.ticketId === row.ticketId).length;
  await noteCodeReviewAgents(row.ticketId, starts);
}

/** How many agents this ticket has started, including ones past the cap. */
export async function cloudAgentStartCount(ticketId: string): Promise<number> {
  const ledger = await loadCloudAgentLedger();
  return ledger.starts.filter((start) => start.ticketId === ticketId).length;
}

export function ticketForAgentFromLedger(
  ledger: LedgerFile,
  agentId: string,
): string | undefined {
  return (
    ledger.starts.find((s) => s.agentId === agentId)?.ticketId ??
    ledger.runs.find((r) => r.agentId === agentId && r.ticketId)?.ticketId
  );
}

const FACTORY_MARK =
  /^\s*##\s*(Setup blocked|Grill(?: round \d+)?|Wayfinder|Orient|Decision)\b/i;
const FACTORY_NOTE =
  /^\s*(human replied\b|archived —|cleared stuck|retry after|was abandoned|coder failed \d|stack planner unavailable)/i;

/** True when text is a factory alert / bookkeeping note, not a ticket to code. */
export function isFactoryMessageNotTask(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  if (FACTORY_MARK.test(t) || FACTORY_NOTE.test(t)) return true;
  if (/^https?:\/\/\S+$/.test(t)) return true;
  return false;
}

export class NotACodingTaskError extends Error {
  readonly code = "not_a_coding_task";
  constructor(preview: string) {
    super(
      `not_a_coding_task: refused to start a Cloud Agent on a factory message (${preview.slice(0, 80)})`,
    );
  }
}

export function assertCodingTask(task: string): void {
  if (isFactoryMessageNotTask(task)) {
    throw new NotACodingTaskError(task.replace(/\s+/g, " ").trim());
  }
}
