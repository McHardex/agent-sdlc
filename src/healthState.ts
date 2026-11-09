/**
 * Nightly health memory: last nights, the open canary, and whether
 * stabilization has ended. Missing file means no nights yet.
 */
import path from "node:path";
import { readJsonFileOrNull, writeJsonAtomic } from "./jsonFile.ts";
import { log } from "./log.ts";
import { getActive, workspaceDir } from "./workspace.ts";

export const CANARY_REPOS = ["McHardex/rickandmorty", "McHardex/apod"] as const;
export const CANARY_AGENT_CAP = 1;
export const CANARY_BUDGET_USD = 0.5;
export const CANARY_STUCK_MS = 24 * 60 * 60 * 1000;

export type HealthNight = {
  at: string;
  ok: boolean;
  failed: string[];
  /** This night opened a canary or closed the previous one. */
  canary: boolean;
};

export type OpenCanary = {
  repo: string;
  issueUrl: string;
  ticketId: string;
  openedAt: string;
};

export type HealthState = {
  nights: HealthNight[];
  lastCanaryRepo?: string;
  openCanary?: OpenCanary;
  /** Failed-check signature that already has a fix issue. */
  openFixKey?: string;
  stabilization: "on" | "ended";
};

export function emptyHealthState(): HealthState {
  return { nights: [], stabilization: "on" };
}

export function nextCanaryRepo(last?: string): string {
  const index = CANARY_REPOS.indexOf(last as (typeof CANARY_REPOS)[number]);
  if (index < 0) return CANARY_REPOS[0];
  return CANARY_REPOS[(index + 1) % CANARY_REPOS.length]!;
}

export function stabilizationAfter(nights: HealthNight[]): "on" | "ended" {
  const recent = nights.slice(0, 3);
  if (recent.length < 3) return "on";
  return recent.every((night) => night.ok && night.canary) ? "ended" : "on";
}

async function healthPath(): Promise<string> {
  const { workspaceId } = await getActive();
  return path.join(workspaceDir(workspaceId), "health.json");
}

export async function loadHealthState(): Promise<HealthState> {
  const data = await readJsonFileOrNull<Partial<HealthState>>(await healthPath());
  if (!data) return emptyHealthState();
  return {
    nights: Array.isArray(data.nights) ? data.nights.slice(0, 14) : [],
    ...(data.lastCanaryRepo ? { lastCanaryRepo: data.lastCanaryRepo } : {}),
    ...(data.openCanary ? { openCanary: data.openCanary } : {}),
    ...(data.openFixKey ? { openFixKey: data.openFixKey } : {}),
    stabilization: data.stabilization === "ended" ? "ended" : "on",
  };
}

export async function saveHealthState(state: HealthState): Promise<void> {
  await writeJsonAtomic(await healthPath(), {
    ...state,
    nights: state.nights.slice(0, 14),
  });
}

/** Canary tickets may start one Cloud Agent. A bad health file keeps the normal cap. */
export async function canaryAgentCap(ticketId: string): Promise<number | undefined> {
  try {
    const state = await loadHealthState();
    if (state.openCanary?.ticketId === ticketId) return CANARY_AGENT_CAP;
  } catch (error) {
    log.warn("health", "Could not read canary cap", {
      ticket: ticketId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return undefined;
}
