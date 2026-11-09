/**
 * Append-only daily journal of factory events. The scoreboard and the
 * improvement loop read this. Never stores secrets.
 */
import { appendFile, mkdir, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { log } from "./log.ts";
import { getActive, workspaceDir } from "./workspace.ts";

export const FACTORY_STAGES = [
  "intake",
  "classify",
  "waiting_on_you",
  "seat_wait",
  "coding",
  "pr_checks",
  "ready",
  "post_pr",
] as const;

export type FactoryStage = (typeof FACTORY_STAGES)[number];

export type JournalFields = Record<string, string | number | boolean | null>;

export type JournalEvent = {
  at: string;
  kind: string;
  ticketId?: string;
  stage?: FactoryStage;
  fields: JournalFields;
};

const SECRET_KEY = /token|secret|password|authorization|api[-_]?key/i;
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
let prunedOnce = false;

export function stageForJobStatus(status: string): FactoryStage | undefined {
  switch (status) {
    case "queued":
    case "paused_budget":
      return "seat_wait";
    case "running":
      return "coding";
    case "needs_you":
      return "waiting_on_you";
    case "pr_opened":
    case "pr_paused":
    case "pr_closed":
      return "ready";
    default:
      return undefined;
  }
}

function scrub(fields: Record<string, unknown> | undefined): JournalFields {
  const out: JournalFields = {};
  for (const [key, value] of Object.entries(fields ?? {})) {
    if (SECRET_KEY.test(key)) continue;
    if (typeof value === "string") out[key] = value.slice(0, 500);
    else if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
    else if (typeof value === "boolean" || value === null) out[key] = value;
  }
  return out;
}

async function journalDir(): Promise<string> {
  const { workspaceId } = await getActive();
  return path.join(workspaceDir(workspaceId), "journal");
}

export async function recordJournal(
  event: Omit<JournalEvent, "at" | "fields"> & {
    at?: string;
    fields?: Record<string, unknown>;
  },
): Promise<void> {
  try {
    const dir = await journalDir();
    await mkdir(dir, { recursive: true });
    const at = event.at ?? new Date().toISOString();
    const row: JournalEvent = {
      at,
      kind: event.kind,
      ...(event.ticketId ? { ticketId: event.ticketId } : {}),
      ...(event.stage ? { stage: event.stage } : {}),
      fields: scrub(event.fields),
    };
    await appendFile(
      path.join(dir, `${at.slice(0, 10)}.jsonl`),
      `${JSON.stringify(row)}\n`,
    );
    if (!prunedOnce) {
      prunedOnce = true;
      await pruneOldJournalFiles(dir);
    }
  } catch (error) {
    log.warn("journal", "Could not record event", {
      kind: event.kind,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function pruneOldJournalFiles(dir: string): Promise<void> {
  const cutoff = Date.now() - KEEP_MS;
  for (const name of await readdir(dir)) {
    const day = name.match(/^(\d{4}-\d{2}-\d{2})\.jsonl$/)?.[1];
    if (!day) continue;
    if (Date.parse(`${day}T00:00:00Z`) < cutoff) {
      await rm(path.join(dir, name), { force: true });
    }
  }
}

export async function readJournal(sinceIso: string): Promise<JournalEvent[]> {
  const dir = await journalDir();
  let names: string[];
  try {
    names = (await readdir(dir)).filter((n) => n.endsWith(".jsonl")).sort();
  } catch {
    return [];
  }
  const events: JournalEvent[] = [];
  for (const name of names) {
    const day = name.slice(0, 10);
    if (`${day}T23:59:59.999Z` < sinceIso) continue;
    const raw = await readFile(path.join(dir, name), "utf8");
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      const event = JSON.parse(line) as JournalEvent;
      if (event.at >= sinceIso) events.push(event);
    }
  }
  return events;
}
