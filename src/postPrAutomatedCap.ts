import { routeAttention } from "./attentionRouter.ts";
import type { JudgePort } from "./judge.ts";
import type {
  CloudAgentCoderPort,
  JobRecord,
  MemoryPort,
  NotifierPort,
  Priority,
} from "./ports.ts";
import { log } from "./log.ts";

/** Shared per-PR budget for automated coder.followUp after a GitHub PR exists. */
export const MAX_POST_PR_AUTOMATED_FOLLOW_UPS = 3;

/** Append-only counter rows — ignored by ticket blocking logic. */
export const POST_PR_AUTO_EVENT_PREFIX = "post-pr-auto:";

/** Manager lifted the follow-up limit for one pull request until this time. */
export const POST_PR_WAIVE_PREFIX = "post-pr-waive:";

const PR_URL_RE = /^https:\/\/github\.com\/.+\/pull\/\d+/i;

export function isGitHubPrUrl(detail: string | undefined): boolean {
  const s = detail?.trim() ?? "";
  return s.length > 0 && PR_URL_RE.test(s);
}

export function normalizePrUrl(prUrl: string): string {
  return prUrl.trim().replace(/\/$/, "");
}

export function countPostPrAutomatedFollowUps(
  jobs: JobRecord[],
  prUrl: string,
): number {
  const target = normalizePrUrl(prUrl);
  let n = 0;
  for (const job of jobs) {
    if (!job.eventId.startsWith(POST_PR_AUTO_EVENT_PREFIX)) continue;
    if (normalizePrUrl(job.detail) === target) n += 1;
  }
  return n;
}

export function postPrAutomatedCapSummary(
  jobs: JobRecord[],
  prUrl: string,
): { used: number; cap: number; remaining: number } {
  const used = countPostPrAutomatedFollowUps(jobs, prUrl);
  const cap = MAX_POST_PR_AUTOMATED_FOLLOW_UPS;
  return { used, cap, remaining: Math.max(0, cap - used) };
}

export function isPostPrAutomatedCapExceeded(
  jobs: JobRecord[],
  prUrl: string,
): boolean {
  return (
    countPostPrAutomatedFollowUps(jobs, prUrl) >=
    MAX_POST_PR_AUTOMATED_FOLLOW_UPS
  );
}

/** Lift the follow-up limit. Not a daily-spend waiver. Many phrasings count. */
export function isPostPrOverride(text: string): boolean {
  if (/\b(daily|spend|budget)\b/i.test(text)) return false;
  return (
    /\boverride\b/i.test(text) ||
    /\b(lift|waive|ignore|skip|bypass|clear)\b[^.]{0,48}\b(limit|cap|follow-?ups?)\b/i.test(
      text,
    ) ||
    /\b(limit|cap)\b[^.]{0,48}\b(anyway|lifted|waived)\b/i.test(text) ||
    /\b(keep going|go ahead anyway|let it continue)\b/i.test(text)
  );
}

/** The override also asks for work, not only to lift the limit. */
export function overrideIncludesWork(text: string): boolean {
  return /\b(continue|fix|review|investigate|again|clean)\b/i.test(text);
}

/** They want the open pull request reduced to the ticket. */
export function isPrCleanup(text: string): boolean {
  return (
    (/\b(clean\s*up|cleanup)\b/i.test(text) &&
      /\b(pr|pull request|branch|commits?)\b/i.test(text)) ||
    /\b(drop|remove|revert|strip)\b[^.]{0,60}\b(unrelated|extra commits|commits that)\b/i.test(
      text,
    ) ||
    /\b(only the ticket|just the ticket)\b/i.test(text)
  );
}

export const PR_CLEANUP_INSTRUCTION = [
  "Clean this pull request so the diff is only the ticket.",
  "Remove commits and edits that are not that ticket.",
  "Do not add features or refactors.",
  "Do not open a second pull request.",
].join(" ");

export function postPrLimitWaivedUntil(
  jobs: JobRecord[],
  prUrl: string,
): string | undefined {
  const target = normalizePrUrl(prUrl);
  let best = 0;
  let bestIso = "";
  for (const job of jobs) {
    if (!job.eventId.startsWith(POST_PR_WAIVE_PREFIX)) continue;
    const rest = job.eventId.slice(POST_PR_WAIVE_PREFIX.length);
    const sep = rest.indexOf("|");
    if (sep < 0) continue;
    const untilIso = rest.slice(0, sep);
    const url = rest.slice(sep + 1);
    if (normalizePrUrl(url) !== target) continue;
    const t = Date.parse(untilIso);
    if (Number.isFinite(t) && t > best) {
      best = t;
      bestIso = untilIso;
    }
  }
  return best > Date.now() ? bestIso : undefined;
}

export async function waivePostPrLimit(
  memory: MemoryPort,
  prUrl: string,
  untilIso?: string,
): Promise<string> {
  const until =
    untilIso ??
    new Date(`${new Date().toISOString().slice(0, 10)}T23:59:59.999Z`).toISOString();
  const url = normalizePrUrl(prUrl);
  await memory.saveJob({
    eventId: `${POST_PR_WAIVE_PREFIX}${until}|${url}`,
    status: "ignored_duplicate",
    detail: url,
    createdAt: new Date().toISOString(),
  });
  log.info("review", "Manager lifted the post-PR follow-up limit", {
    prUrl: url,
    until,
  });
  return until;
}

export function formatPostPrCapExceededReason(
  used: number,
  cap: number = MAX_POST_PR_AUTOMATED_FOLLOW_UPS,
): string {
  return `This pull request already used ${used} of ${cap} automated fixes. Tell me to lift the post-PR limit, or to clean up this pull request.`;
}

export type PostPrCapExceededResult = {
  status: "post_pr_cap_exceeded";
  detail: string;
};

/** Ping + standard status for human-reply paths (Telegram / brief continue / steer fallback). */
export async function notifySimplePostPrCapExceeded(input: {
  notifier: NotifierPort;
  ticketId: string;
  used: number;
  cap: number;
}): Promise<PostPrCapExceededResult> {
  await input.notifier.notify({
    title: "Post-PR automation limit",
    body: `${input.ticketId}\n${formatPostPrCapExceededReason(input.used, input.cap)}`,
  });
  return { status: "post_pr_cap_exceeded", detail: input.ticketId };
}

export async function recordPostPrAutomatedFollowUp(
  memory: MemoryPort,
  input: {
    prUrl: string;
    ticketId?: string;
    source: string;
    tag: string;
  },
): Promise<void> {
  const prUrl = normalizePrUrl(input.prUrl);
  await memory.saveJob({
    eventId: `${POST_PR_AUTO_EVENT_PREFIX}${input.source}-${input.tag}-${Date.now()}`,
    status: "ignored_duplicate",
    detail: prUrl,
    createdAt: new Date().toISOString(),
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
  });
}

export type PostPrCoderFollowUpResult =
  | {
      ok: true;
      prUrl?: string;
      needsHuman?: { question: string };
    }
  | { ok: false; reason: "cap_exceeded"; used: number; cap: number };

/**
 * Post-PR only: enforce shared automated follow-up cap, then call the coder.
 * When `prUrl` is absent, delegates to coder with no cap (pre-review).
 */
export async function postPrCoderFollowUp(input: {
  memory: MemoryPort;
  coder: CloudAgentCoderPort;
  followUp: Parameters<CloudAgentCoderPort["followUp"]>[0];
  source: string;
  eventTag: string;
  ticketId?: string;
  /** Operator said override. One more follow-up, then the limit applies again. */
  waiveCap?: boolean;
}): Promise<PostPrCoderFollowUpResult> {
  const prUrl = input.followUp.prUrl?.trim();
  if (!prUrl || !isGitHubPrUrl(prUrl)) {
    const ran = await input.coder.followUp(input.followUp);
    return {
      ok: true,
      ...(ran.prUrl ? { prUrl: ran.prUrl } : {}),
      ...(ran.needsHuman ? { needsHuman: ran.needsHuman } : {}),
    };
  }

  const jobs = await input.memory.listJobs();
  const { used, cap } = postPrAutomatedCapSummary(jobs, prUrl);
  const waivedUntil = postPrLimitWaivedUntil(jobs, prUrl);
  const allowed = input.waiveCap || Boolean(waivedUntil);
  if (used >= cap && !allowed) {
    return { ok: false, reason: "cap_exceeded", used, cap };
  }
  if (used >= cap && allowed) {
    log.info("review", "Operator overrode the post-PR follow-up limit", {
      prUrl,
      used,
      cap,
    });
  }

  const ran = await input.coder.followUp(input.followUp);
  await recordPostPrAutomatedFollowUp(input.memory, {
    prUrl,
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
    source: input.source,
    tag: input.eventTag,
  });
  return {
    ok: true,
    ...(ran.prUrl ? { prUrl: ran.prUrl } : {}),
    ...(ran.needsHuman ? { needsHuman: ran.needsHuman } : {}),
  };
}

/** Review webhook path: needs_you row + attention route when shared cap is exhausted. */
export async function handleReviewPostPrCapExceeded(input: {
  memory: MemoryPort;
  notifier: NotifierPort;
  judge: JudgePort;
  priority: Priority | undefined;
  used: number;
  cap: number;
  commentId: string;
  comment: string;
  prUrl: string | undefined;
  followRepo: string;
  followBranch: string;
  agentId: string | undefined;
  ticketId: string | undefined;
  priorForCtx: JobRecord | undefined;
}): Promise<PostPrCapExceededResult> {
  const ask = formatPostPrCapExceededReason(input.used, input.cap);
  log.warn("review", "Post-PR automated cap reached — not calling coder", {
    prUrl: input.prUrl ?? null,
    ticket: input.ticketId ?? null,
    used: input.used,
    cap: input.cap,
  });
  const alreadyWaiting = (await input.memory.listJobs()).some(
    (job) =>
      job.ticketId === input.ticketId &&
      job.status === "needs_you" &&
      /automated fixes/i.test(job.detail),
  );
  if (alreadyWaiting) {
    log.info("review", "Post-PR limit already waiting on the human", {
      ticket: input.ticketId ?? null,
    });
    return {
      status: "post_pr_cap_exceeded",
      detail: input.prUrl ?? input.followRepo,
    };
  }
  await input.memory.saveJob({
    eventId: `review-cap-${input.commentId || Date.now()}`,
    status: "needs_you",
    detail: ask,
    createdAt: new Date().toISOString(),
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
    repoUrl: input.followRepo,
    branch: input.followBranch,
    ...(input.agentId ? { agentId: input.agentId } : {}),
    ...(input.priorForCtx?.agentUrl
      ? { agentUrl: input.priorForCtx.agentUrl }
      : {}),
  });
  await routeAttention({
    judge: input.judge,
    notifier: input.notifier,
    outcome: "needs_you",
    priority: input.priority,
    title: input.ticketId
      ? `Post-PR limit · ${input.ticketId}`
      : "Post-PR limit",
    body: ask,
    scope: "review",
    ...(input.ticketId ? { ticketId: input.ticketId, who: input.ticketId } : {}),
  });
  return {
    status: "post_pr_cap_exceeded",
    detail: input.prUrl ?? input.followRepo,
  };
}
