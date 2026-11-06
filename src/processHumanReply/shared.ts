import type { JobRecord } from "../ports.ts";
import type { OpenNeedsYou } from "../judge.ts";
import { latestByTicketId } from "../jobState.ts";

export function openNeedsYouJobs(jobs: JobRecord[]): OpenNeedsYou[] {
  return [...latestByTicketId(jobs).values()]
    .filter((job) => job.status === "needs_you" && job.ticketId)
    .map((job) => ({
      ticketId: job.ticketId!,
      detail: job.detail,
      ...(job.repoUrl ? { repoUrl: job.repoUrl } : {}),
      ...(job.agentId ? { agentId: job.agentId } : {}),
      ...(job.agentUrl ? { agentUrl: job.agentUrl } : {}),
    }));
}

/** Running jobs that can receive a Cloud Agents steer. */
export function steerableJobs(jobs: JobRecord[]): JobRecord[] {
  return [...latestByTicketId(jobs).values()].filter(
    (job) => job.status === "running" && job.ticketId && job.agentId,
  );
}

/** Any non-stale running claim (may still be waiting for agentId — F13). */
export function claimedRunningJobs(jobs: JobRecord[]): JobRecord[] {
  return [...latestByTicketId(jobs).values()].filter(
    (job) => job.status === "running" && job.ticketId,
  );
}

/**
 * Prefer the fullest ticket body for resume — not the short ## Grill ask.
 * Running/queued first, then any historical row that still looks like the issue.
 */
export function taskTextForTicket(
  jobs: JobRecord[],
  ticketId: string,
  fallback: string,
) {
  const rows = jobs
    .filter((job) => job.ticketId === ticketId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const looksLikeFullTicket = (detail: string) =>
    /##\s*(Goal|Scope|Acceptance)\b/i.test(detail) ||
    (/Phase\s*1/i.test(detail) && /Phase\s*2/i.test(detail)) ||
    (/stacked/i.test(detail) && detail.length > 280);

  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    if (
      (row.status === "running" || row.status === "queued") &&
      row.detail.trim() &&
      !/^##\s*Grill\b/i.test(row.detail.trim())
    ) {
      return row.detail;
    }
  }

  let best: string | undefined;
  for (const row of rows) {
    const d = row.detail?.trim();
    if (!d || /^##\s*Grill\b/i.test(d)) continue;
    if (!looksLikeFullTicket(d)) continue;
    if (!best || d.length > best.length) best = d;
  }
  if (best) return best;

  return fallback;
}

export function repoForTicket(
  jobs: JobRecord[],
  ticketId: string,
): string | undefined {
  const rows = jobs
    .filter((job) => job.ticketId === ticketId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i]!.repoUrl) return rows[i]!.repoUrl;
  }
  return undefined;
}

/** Keep skim fields across resume / steer rows. */
export function carryBrief(
  job?: JobRecord,
): Pick<JobRecord, "summary" | "blurb" | "priority"> {
  return {
    ...(job?.summary ? { summary: job.summary } : {}),
    ...(job?.blurb ? { blurb: job.blurb } : {}),
    ...(job?.priority ? { priority: job.priority } : {}),
  };
}

export function latestJob(
  jobs: JobRecord[],
  ticketId: string,
): JobRecord | undefined {
  return latestByTicketId(jobs).get(ticketId);
}
