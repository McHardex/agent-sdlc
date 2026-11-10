/**
 * Archive Cloud Agents whose factory work is done so they stop counting
 * against Cursor concurrent-agent limits (separate from maxCloudAgentSeats).
 */
import { getPullRequestMergeState } from "./githubPrMerge.ts";
import {
  isResumeAbandonedJob,
  isStaleJob,
  latestByTicketId,
  ticketRetainsCloudAgent,
} from "./jobState.ts";
import { log } from "./log.ts";
import type { JobRecord, MemoryPort } from "./ports.ts";
import { isGitHubPrUrl } from "./postPrAutomatedCap.ts";

function isStaleJobLike(job: JobRecord): boolean {
  try {
    return isStaleJob(job);
  } catch {
    return false;
  }
}

const API = "https://api.cursor.com/v1";

export type CloudAgentListItem = {
  id: string;
  name?: string;
  status?: string;
  url?: string;
  createdAt?: string;
  updatedAt?: string;
  latestRunId?: string;
};

function resolveApiKey(explicit?: string): string {
  const key =
    explicit?.trim() ||
    process.env.CLOUD_AGENT_CODER_API_KEY?.trim() ||
    "";
  if (!key) throw new Error("CLOUD_AGENT_CODER_API_KEY required to prune Cloud Agents");
  return key;
}

async function cursorFetch(
  path: string,
  init: RequestInit | undefined,
  apiKey: string,
): Promise<Response> {
  const authHeader = `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}`;
  return fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: authHeader,
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
}

export async function listCloudAgents(input?: {
  apiKey?: string;
  limit?: number;
  includeArchived?: boolean;
}): Promise<CloudAgentListItem[]> {
  const apiKey = resolveApiKey(input?.apiKey);
  const limit = Math.min(100, Math.max(1, input?.limit ?? 100));
  const includeArchived = input?.includeArchived ?? false;
  const items: CloudAgentListItem[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const qs = new URLSearchParams({
      limit: String(limit),
      includeArchived: includeArchived ? "true" : "false",
    });
    if (cursor) qs.set("cursor", cursor);
    const res = await cursorFetch(`/agents?${qs}`, undefined, apiKey);
    if (!res.ok) {
      throw new Error(`list Cloud Agents failed: ${res.status} ${await res.text()}`);
    }
    const body = (await res.json()) as {
      items?: CloudAgentListItem[];
      nextCursor?: string;
    };
    items.push(...(body.items ?? []));
    if (!body.nextCursor) break;
    cursor = body.nextCursor;
  }
  return items;
}

export async function archiveCloudAgent(input: {
  agentId: string;
  apiKey?: string;
}): Promise<void> {
  const apiKey = resolveApiKey(input.apiKey);
  const res = await cursorFetch(
    `/agents/${encodeURIComponent(input.agentId)}/archive`,
    { method: "POST" },
    apiKey,
  );
  if (!res.ok) {
    throw new Error(
      `archive Cloud Agent ${input.agentId} failed: ${res.status} ${await res.text()}`,
    );
  }
}

export async function unarchiveCloudAgent(input: {
  agentId: string;
  apiKey?: string;
}): Promise<void> {
  const apiKey = resolveApiKey(input.apiKey);
  const res = await cursorFetch(
    `/agents/${encodeURIComponent(input.agentId)}/unarchive`,
    { method: "POST" },
    apiKey,
  );
  if (!res.ok) {
    throw new Error(
      `unarchive Cloud Agent ${input.agentId} failed: ${res.status} ${await res.text()}`,
    );
  }
}

const DONE_STATUSES = new Set([
  "pr_closed",
  "abandoned",
  "archived",
  "ignored_noise",
  "ignored",
]);

/** @internal Exported for unit tests */
export function agentIdsFromDoneJobs(jobs: JobRecord[]): Map<string, string> {
  /** agentId → reason */
  const out = new Map<string, string>();
  for (const job of latestByTicketId(jobs).values()) {
    if (!job.agentId) continue;
    if (isResumeAbandonedJob(job)) continue;
    if (DONE_STATUSES.has(job.status)) {
      out.set(job.agentId, `${job.ticketId ?? "?"}:${job.status}`);
      continue;
    }
  }
  return out;
}

/**
 * Archive Cloud Agents for finished factory work (merged/closed PR, abandoned, ignored).
 * Also archives ACTIVE agents whose remembered PR is merged/closed on GitHub.
 */
export async function pruneFinishedCloudAgents(input: {
  memory: MemoryPort;
  apiKey?: string;
  /** When set, only these agent ids (e.g. one-shot CLI). */
  onlyAgentIds?: string[];
}): Promise<{ archived: string[]; skipped: number; errors: string[] }> {
  const jobs = await input.memory.listJobs();
  const fromMemory = agentIdsFromDoneJobs(jobs);
  const archived: string[] = [];
  const errors: string[] = [];
  let skipped = 0;

  // Also check open/pr_opened rows whose PR is actually merged/closed.
  for (const job of latestByTicketId(jobs).values()) {
    if (!job.agentId || !isGitHubPrUrl(job.detail)) continue;
    if (fromMemory.has(job.agentId)) continue;
    if (job.status !== "pr_opened" && job.status !== "pr_paused") continue;
    try {
      const merge = await getPullRequestMergeState({ prUrl: job.detail.trim() });
      if (merge && (merge.merged || merge.state === "closed")) {
        fromMemory.set(
          job.agentId,
          `${job.ticketId ?? "?"}:pr-${merge.merged ? "merged" : "closed"}`,
        );
      }
    } catch (error) {
      log.warn("cloud-agent-prune", "PR state check failed", {
        ticket: job.ticketId ?? null,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  let candidates = [...fromMemory.entries()];
  if (input.onlyAgentIds?.length) {
    const allow = new Set(input.onlyAgentIds);
    candidates = candidates.filter(([id]) => allow.has(id));
  }

  // Live API agents: archive done-memory matches, and IDLE agents not holding
  // an active factory seat (running/queued/needs_you/pr_opened).
  const activeSeatIds = new Set<string>();
  const liveTickets = new Set<string>();
  for (const job of latestByTicketId(jobs).values()) {
    if (!job.ticketId) continue;
    const live =
      isResumeAbandonedJob(job) ||
      ["running", "queued", "needs_you", "pr_opened", "pr_paused", "paused_budget"].includes(
        job.status,
      );
    if (!live) continue;
    if (!isResumeAbandonedJob(job) && isStaleJobLike(job)) continue;
    liveTickets.add(job.ticketId);
    if (job.agentId) activeSeatIds.add(job.agentId);
  }
  // A resume row often drops agentId. Keep every agent that live ticket used,
  // so prune does not archive it and force a second (capped) agent.
  for (const job of jobs) {
    if (job.agentId && job.ticketId && liveTickets.has(job.ticketId)) {
      activeSeatIds.add(job.agentId);
    }
  }
  try {
    const { loadCloudAgentLedger } = await import("./cloudAgentLedger.ts");
    const ledger = await loadCloudAgentLedger();
    for (const start of ledger.starts) {
      if (ticketRetainsCloudAgent(jobs, start.ticketId)) {
        activeSeatIds.add(start.agentId);
      }
    }
  } catch {
    // ledger missing is fine
  }

  try {
    const live = await listCloudAgents({
      ...(input.apiKey ? { apiKey: input.apiKey } : {}),
      includeArchived: false,
    });
    const doneIds = new Set(fromMemory.keys());
    for (const agent of live) {
      if (doneIds.has(agent.id)) {
        if (!candidates.some(([id]) => id === agent.id)) {
          candidates.push([agent.id, fromMemory.get(agent.id) ?? "memory-done"]);
        }
        continue;
      }
      // IDLE / finished agents with no active factory seat → free Cursor concurrency.
      const st = (agent.status || "").toUpperCase();
      if (
        (st === "IDLE" || st === "FINISHED" || st === "ERROR" || st === "EXPIRED") &&
        !activeSeatIds.has(agent.id)
      ) {
        if (!candidates.some(([id]) => id === agent.id)) {
          candidates.push([agent.id, `linger:${st || "unknown"}`]);
        }
      }
    }
    log.info("cloud-agent-prune", "Listed Cloud Agents", {
      active: live.length,
      pruneCandidates: candidates.length,
      activeSeats: activeSeatIds.size,
    });
  } catch (error) {
    log.warn("cloud-agent-prune", "Could not list agents — pruning from memory only", {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  const seen = new Set<string>();
  for (const [agentId, reason] of candidates) {
    if (seen.has(agentId)) continue;
    seen.add(agentId);
    try {
      await archiveCloudAgent({
        agentId,
        ...(input.apiKey ? { apiKey: input.apiKey } : {}),
      });
      archived.push(agentId);
      log.info("cloud-agent-prune", "Archived finished Cloud Agent", {
        agentId,
        reason,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      errors.push(`${agentId}: ${msg}`);
      log.warn("cloud-agent-prune", "Archive failed", { agentId, error: msg });
    }
  }

  return { archived, skipped, errors };
}
