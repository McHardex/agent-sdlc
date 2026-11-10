import type { JobRecord } from "../ports.ts";
import type { OpenNeedsYou } from "../judge.ts";
import { latestByTicketId } from "../jobState.ts";
import { isGitHubPrUrl } from "../postPrAutomatedCap.ts";
import { fetchTicketById } from "../githubDeskOps.ts";
import { isFactoryMessageNotTask } from "../cloudAgentLedger.ts";
import { log } from "../log.ts";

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

/** needs_you / gate shells must never be sent to the Cloud Agent as the task. */
export function isNeedsYouAskShell(detail: string): boolean {
  const d = detail.trim();
  return /^##\s*(Grill|Orient|Wayfinder|Decision|Setup blocked)\b/im.test(d);
}

/** Format spend ledger lines for desk prompts (one shared shape). */
export function formatSpendFactsPlain(spend: {
  cursorDayUsd: number;
  cursorMonthUsd: number;
  typesafeDayUsd: number;
  typesafeMonthUsd: number;
  tickets: Array<{
    ticketId: string;
    cursorUsd: number;
    typesafeUsd: number;
  }>;
}): string {
  return [
    `Cursor today: $${spend.cursorDayUsd.toFixed(4)} / month: $${spend.cursorMonthUsd.toFixed(4)}`,
    `Judge today: $${spend.typesafeDayUsd.toFixed(4)} / month: $${spend.typesafeMonthUsd.toFixed(4)}`,
    spend.tickets.length
      ? `Top tickets: ${spend.tickets
          .slice(0, 5)
          .map(
            (t) =>
              `${t.ticketId} cursor=$${t.cursorUsd.toFixed(4)} judge=$${t.typesafeUsd.toFixed(4)}`,
          )
          .join("; ")}`
      : "No per-ticket Cursor coding spend recorded yet (failed Cloud Agent creates do not bill).",
  ].join("\n");
}

function ticketBlobFromIssue(ticket: {
  id: string;
  title: string;
  body: string;
}): string {
  return `${ticket.id}: ${ticket.title}\n\n${ticket.body}`.slice(0, 12_000);
}

/**
 * Prefer the fullest ticket body for resume — never Grill/Orient/Decision/Setup shells.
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
    (/stacked/i.test(detail) && detail.length > 280) ||
    // owner/repo#N: title… issue body (common intake shape)
    new RegExp(
      `^${ticketId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:`,
      "i",
    ).test(detail.trim()) ||
    (/^GH-\d+\s*:/i.test(detail.trim()) && detail.length > 80);

  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    const d = row.detail?.trim() ?? "";
    if (!d || isNeedsYouAskShell(d) || isFactoryMessageNotTask(d)) continue;
    if (
      (row.status === "running" ||
        row.status === "queued" ||
        row.status === "abandoned") &&
      d.length > 40
    ) {
      return d;
    }
  }

  let best: string | undefined;
  for (const row of rows) {
    const d = row.detail?.trim();
    if (!d || isNeedsYouAskShell(d) || isFactoryMessageNotTask(d)) continue;
    if (!looksLikeFullTicket(d) && d.length < 120) continue;
    if (!best || d.length > best.length) best = d;
  }
  if (best) return best;

  const fb = fallback.trim();
  if (fb && !isNeedsYouAskShell(fb) && !isFactoryMessageNotTask(fb)) {
    return fallback;
  }
  // Never return a needs_you shell as the coding task.
  return "";
}

/**
 * Coding task for resume/retry. Never returns a needs_you shell — fetches GitHub if needed.
 */
export async function resolveCodingTaskText(input: {
  jobs: JobRecord[];
  ticketId: string;
  fallback?: string;
}): Promise<string> {
  const local = taskTextForTicket(
    input.jobs,
    input.ticketId,
    input.fallback?.trim() || "",
  );
  if (local.trim() && !isNeedsYouAskShell(local)) {
    return local;
  }
  try {
    const ticket = await fetchTicketById({ ticketId: input.ticketId });
    const blob = ticketBlobFromIssue(ticket);
    log.info("human-reply", "Fetched ticket body for coding resume", {
      ticket: input.ticketId,
      chars: blob.length,
    });
    return blob;
  } catch (error) {
    log.warn("human-reply", "Could not fetch ticket for coding resume", {
      ticket: input.ticketId,
      error: error instanceof Error ? error.message : String(error),
    });
    // Last resort — never feed the ask shell to the coder.
    if (local.trim() && !isNeedsYouAskShell(local)) return local;
    return `${input.ticketId}: (ticket body unavailable — continue the labeled issue work)`;
  }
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

/** Latest GitHub PR URL on this ticket (ignores cap counter rows on detail). */
export function prUrlOnTicket(
  jobs: JobRecord[],
  ticketId: string,
): string | undefined {
  const latest = latestByTicketId(jobs).get(ticketId);
  if (latest && isGitHubPrUrl(latest.detail)) return latest.detail.trim();
  for (let i = jobs.length - 1; i >= 0; i -= 1) {
    const job = jobs[i];
    if (job?.ticketId === ticketId && isGitHubPrUrl(job.detail)) {
      return job.detail.trim();
    }
  }
  return undefined;
}
