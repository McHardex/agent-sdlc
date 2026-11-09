/**
 * Operator prune: archive Cloud Agent (best-effort) and mark job memory `archived`.
 * Unarchive restores Cloud Agent + a usable memory status.
 */
import { archiveCloudAgent, unarchiveCloudAgent } from "./cloudAgentPrune.ts";
import { latestByTicketId } from "./jobState.ts";
import { compactJobRecords } from "./memory.ts";
import { log } from "./log.ts";
import type { JobRecord, JobStatus, MemoryPort } from "./ports.ts";

export type ArchiveJobResult = {
  ticketId: string | null;
  agentId: string | null;
  agentArchived: boolean;
  alreadyArchived: boolean;
  error?: string;
};

export type UnarchiveJobResult = {
  ticketId: string | null;
  agentId: string | null;
  agentUnarchived: boolean;
  restoredStatus: JobStatus | null;
  alreadyActive: boolean;
  error?: string;
};

function priorStatusBeforeArchive(
  jobs: JobRecord[],
  ticketId: string,
): JobStatus {
  const history = jobs
    .filter((j) => j.ticketId === ticketId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (let i = history.length - 1; i >= 0; i--) {
    const s = history[i]!.status;
    if (s === "archived") continue;
    if (
      s === "pr_opened" ||
      s === "pr_paused" ||
      s === "needs_you" ||
      s === "queued" ||
      s === "running"
    ) {
      return s;
    }
  }
  return "abandoned";
}

function resolveTarget(
  jobs: JobRecord[],
  input: { ticketId?: string; eventId?: string },
): JobRecord | undefined {
  const compact = compactJobRecords(jobs);
  const ticketId = input.ticketId?.trim();
  if (ticketId) {
    return (
      compact.find((j) => j.ticketId === ticketId) ??
      latestByTicketId(jobs).get(ticketId)
    );
  }
  const eventId = input.eventId?.trim();
  if (eventId) {
    return (
      compact.find((j) => j.eventId === eventId) ??
      [...jobs].reverse().find((j) => j.eventId === eventId)
    );
  }
  return undefined;
}

async function tryArchiveAgent(agentId: string | undefined): Promise<{
  agentArchived: boolean;
  error?: string;
}> {
  if (!agentId) return { agentArchived: false };
  try {
    await archiveCloudAgent({ agentId });
    return { agentArchived: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Already archived / gone is fine for prune.
    if (/404|already|archiv/i.test(message)) {
      return { agentArchived: true };
    }
    log.warn("job-archive", "Cloud Agent archive failed", {
      agentId,
      error: message,
    });
    return { agentArchived: false, error: message };
  }
}

/** Mark one remembered job archived and archive its Cloud Agent when present. */
export async function archiveRememberedJob(input: {
  memory: MemoryPort;
  ticketId?: string;
  eventId?: string;
}): Promise<ArchiveJobResult> {
  const jobs = await input.memory.listJobs();
  const target = resolveTarget(jobs, input);
  if (!target) {
    return {
      ticketId: input.ticketId?.trim() || null,
      agentId: null,
      agentArchived: false,
      alreadyArchived: false,
      error: "job not found",
    };
  }
  const ticketId = target.ticketId ?? null;
  if (target.status === "archived") {
    return {
      ticketId,
      agentId: target.agentId ?? null,
      agentArchived: false,
      alreadyArchived: true,
    };
  }

  const agent = await tryArchiveAgent(target.agentId);
  await input.memory.saveJob({
    ...target,
    eventId: `archive-${ticketId ?? target.eventId}-${Date.now()}`,
    status: "archived",
    detail: target.detail?.trim()
      ? `archived — was ${target.status}: ${target.detail}`
      : `archived — was ${target.status}`,
    createdAt: new Date().toISOString(),
  });
  log.info("job-archive", "Archived remembered job", {
    ticket: ticketId,
    agentId: target.agentId ?? null,
    agentArchived: agent.agentArchived,
  });
  return {
    ticketId,
    agentId: target.agentId ?? null,
    agentArchived: agent.agentArchived,
    alreadyArchived: false,
    error: agent.error,
  };
}

/** Archive every non-archived compact job (operator “Archive all”). */
export async function archiveAllRememberedJobs(input: {
  memory: MemoryPort;
}): Promise<{ results: ArchiveJobResult[]; archived: number }> {
  const jobs = await input.memory.listJobs();
  const targets = compactJobRecords(jobs).filter((j) => j.status !== "archived");
  const results: ArchiveJobResult[] = [];
  for (const job of targets) {
    const result = await archiveRememberedJob({
      memory: input.memory,
      ticketId: job.ticketId,
      eventId: job.ticketId ? undefined : job.eventId,
    });
    results.push(result);
  }
  return {
    results,
    archived: results.filter((r) => !r.alreadyArchived && !r.error?.includes("not found"))
      .length,
  };
}

export async function tryUnarchiveAgent(agentId: string | undefined): Promise<{
  agentUnarchived: boolean;
  error?: string;
}> {
  if (!agentId) return { agentUnarchived: false };
  try {
    await unarchiveCloudAgent({ agentId });
    return { agentUnarchived: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/404|already|unarchiv/i.test(message)) {
      return { agentUnarchived: true };
    }
    log.warn("job-archive", "Cloud Agent unarchive failed", {
      agentId,
      error: message,
    });
    return { agentUnarchived: false, error: message };
  }
}

/**
 * When a ticket is live again after archive: unarchive its Cloud Agent if known.
 * Returns the remembered binding for reuse (followUp) when branch/PR exist.
 */
export async function reactivateTicketCloudAgent(input: {
  memory: MemoryPort;
  ticketId: string;
}): Promise<{
  agentId?: string;
  agentUrl?: string;
  branch?: string;
  prUrl?: string;
  agentUnarchived: boolean;
}> {
  const jobs = await input.memory.listJobs();
  const latest = latestByTicketId(jobs).get(input.ticketId);
  const agentId = latest?.agentId;
  if (!agentId) {
    return { agentUnarchived: false };
  }
  const un = await tryUnarchiveAgent(agentId);
  const fromDetail = latest.detail?.match(
    /https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/\d+/i,
  )?.[0];
  const prUrl =
    fromDetail ||
    (latest.detail && /^https:\/\/github\.com\/.+\/pull\/\d+/i.test(latest.detail.trim())
      ? latest.detail.trim()
      : undefined);
  log.info("job-archive", "Reactivated Cloud Agent for ticket", {
    ticket: input.ticketId,
    agentId,
    agentUnarchived: un.agentUnarchived,
    reuseBranch: latest.branch ?? null,
    reusePr: prUrl ?? null,
  });
  return {
    agentId,
    ...(latest.agentUrl ? { agentUrl: latest.agentUrl } : {}),
    ...(latest.branch ? { branch: latest.branch } : {}),
    ...(prUrl ? { prUrl } : {}),
    agentUnarchived: un.agentUnarchived,
  };
}

/** Restore an archived job + Cloud Agent for Live / steer / intake. */
export async function unarchiveRememberedJob(input: {
  memory: MemoryPort;
  ticketId?: string;
  eventId?: string;
}): Promise<UnarchiveJobResult> {
  const jobs = await input.memory.listJobs();
  const target = resolveTarget(jobs, input);
  if (!target) {
    return {
      ticketId: input.ticketId?.trim() || null,
      agentId: null,
      agentUnarchived: false,
      restoredStatus: null,
      alreadyActive: false,
      error: "job not found",
    };
  }
  const ticketId = target.ticketId ?? null;
  if (target.status !== "archived") {
    return {
      ticketId,
      agentId: target.agentId ?? null,
      agentUnarchived: false,
      restoredStatus: target.status,
      alreadyActive: true,
    };
  }

  const agent = await tryUnarchiveAgent(target.agentId);
  const restoredStatus = ticketId
    ? priorStatusBeforeArchive(jobs, ticketId)
    : "abandoned";
  const detail =
    restoredStatus === "abandoned"
      ? `unarchived — was archived; ready for pickup`
      : target.detail?.replace(/^archived — was \w+:\s*/i, "") ||
        `unarchived — restored as ${restoredStatus}`;

  await input.memory.saveJob({
    ...target,
    eventId: `unarchive-${ticketId ?? target.eventId}-${Date.now()}`,
    status: restoredStatus,
    detail,
    createdAt: new Date().toISOString(),
  });
  log.info("job-archive", "Unarchived remembered job", {
    ticket: ticketId,
    agentId: target.agentId ?? null,
    restoredStatus,
    agentUnarchived: agent.agentUnarchived,
  });
  return {
    ticketId,
    agentId: target.agentId ?? null,
    agentUnarchived: agent.agentUnarchived,
    restoredStatus,
    alreadyActive: false,
    error: agent.error,
  };
}
