import { routeAttention } from "./attentionRouter.ts";
import type { JudgePort } from "./judge.ts";
import { buildNeedsYouNotify } from "./needsYouNotify.ts";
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

export function formatPostPrCapExceededReason(
  used: number,
  cap: number = MAX_POST_PR_AUTOMATED_FOLLOW_UPS,
): string {
  return `Automated post-PR fix limit reached (${used}/${cap}). Comment on the PR or steer the agent on an open needs_you thread — automated follow-ups are paused until then.`;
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
  if (used >= cap) {
    return { ok: false, reason: "cap_exceeded", used, cap };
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
  const ping = buildNeedsYouNotify({
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
    ask,
    taskPreview: input.priorForCtx?.detail || input.comment.slice(0, 200),
    ...(input.priorForCtx?.summary
      ? { summary: input.priorForCtx.summary }
      : {}),
    ...(input.priorForCtx?.blurb ? { context: input.priorForCtx.blurb } : {}),
    repoUrl: input.followRepo,
    ...(input.priorForCtx?.agentUrl
      ? { agentUrl: input.priorForCtx.agentUrl }
      : {}),
    ...(input.prUrl ? { prUrl: input.prUrl } : {}),
  });
  await routeAttention({
    judge: input.judge,
    notifier: input.notifier,
    outcome: "needs_you",
    priority: input.priority,
    title: "Post-PR automation limit",
    body: ping.body,
    bodyIsHtml: true,
    choices: ping.choices,
    scope: "review",
    ...(input.ticketId ? { ticketId: input.ticketId, who: input.ticketId } : {}),
  });
  return {
    status: "post_pr_cap_exceeded",
    detail: input.prUrl ?? input.followRepo,
  };
}
