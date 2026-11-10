/**
 * Review follow-up checklist (shared by Inngest worker + tests).
 * Judge decides with full PR context; coder only runs on ready_to_code and watchable open PRs.
 */
import { routeAttention } from "./attentionRouter.ts";
import type { CloudAgentCoderPort, MemoryPort, NotifierPort } from "./ports.ts";
import type { JudgePort } from "./judge.ts";
import { findJobByPrUrl, latestJobByPrUrl } from "./jobState.ts";
import { getPullRequestMergeState } from "./githubPrMerge.ts";
import { isBotCommenter } from "./githubReviews.ts";
import { fetchPrReviewContext } from "./qualityGate.ts";
import { maybeAppendReviewLesson } from "./reviewLessons.ts";
import { withJudgeSpendTicket } from "./judgeSpendContext.ts";
import { buildNeedsYouNotify } from "./needsYouNotify.ts";
import {
  buildReviewActivityNotify,
  reviewCommentExcerpt,
} from "./operatorNotify.ts";
import {
  handleReviewPostPrCapExceeded,
  postPrCoderFollowUp,
} from "./postPrAutomatedCap.ts";
import { log } from "./log.ts";

export type ProcessReviewInput = {
  comment: string;
  commentId?: string;
  prUrl?: string;
  repoUrl: string;
  branch: string;
  agentId?: string;
  /** GitHub login when known (Ticket Intake / webhook). */
  commenterUser?: string;
  judge: JudgePort;
  coder: CloudAgentCoderPort;
  memory: MemoryPort;
  notifier: NotifierPort;
  /** Inject for tests — default hits GitHub. */
  getMergeState?: typeof getPullRequestMergeState;
  /** Inject for tests — default hits GitHub. */
  fetchReviewContext?: typeof fetchPrReviewContext;
};

export async function processReview(
  input: ProcessReviewInput,
): Promise<{ status: string; detail?: string }> {
  const ticketId = input.prUrl
    ? latestJobByPrUrl({
        jobs: await input.memory.listJobs(),
        prUrl: input.prUrl,
      })?.ticketId
    : undefined;
  return withJudgeSpendTicket(ticketId, () => processReviewBody(input));
}

async function processReviewBody(
  input: ProcessReviewInput,
): Promise<{ status: string; detail?: string }> {
  const {
    comment,
    commentId = "",
    prUrl,
    repoUrl,
    branch,
    agentId: agentIdFromEvent,
    commenterUser, judge,
    coder,
    memory,
    notifier,
    getMergeState = getPullRequestMergeState,
    fetchReviewContext = fetchPrReviewContext,
  } = input;

  const isConflict = commentId.startsWith("conflict:");
  log.info(
    "review",
    isConflict ? "Got a merge-conflict follow-up" : "Got a review comment",
    {
      prUrl: prUrl ?? null,
      commentId: commentId || null,
      commenter: commenterUser ?? null,
      preview: comment.slice(0, 100),
    },
  );

  // Hard gate: paused/closed PRs never wake the coder (webhook may still fire).
  if (prUrl) {
    const latest = latestJobByPrUrl({
      jobs: await memory.listJobs(),
      prUrl,
    });
    if (latest?.status === "pr_paused") {
      log.info("review", "Skipping — PR is paused (Judge)", { prUrl });
      return { status: "skipped_pr_paused", detail: prUrl };
    }
    if (latest?.status === "pr_closed") {
      log.info("review", "Skipping — PR is closed in memory", { prUrl });
      return { status: "skipped_pr_closed", detail: prUrl };
    }
  }

  const priorForCtx = prUrl
    ? latestJobByPrUrl({ jobs: await memory.listJobs(), prUrl })
    : undefined;
  const ticketGoal =
    priorForCtx?.summary ||
    priorForCtx?.blurb ||
    priorForCtx?.detail ||
    undefined;

  let changedFiles: string[] = [];
  let diffSummary = "";
  if (prUrl && !isConflict) {
    try {
      const ctx = await fetchReviewContext(prUrl);
      changedFiles = ctx.files;
      diffSummary = ctx.diffExcerpt;
    } catch (error) {
      log.warn("review", "Could not load PR context for Judge", {
        prUrl,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const commenterKind: "human" | "bot" | "unknown" = commenterUser
    ? isBotCommenter(commenterUser)
      ? "bot"
      : "human"
    : isConflict
      ? "unknown"
      : "unknown";

  const decision = await judge.classify({
    text: comment,
    context: {
      ...(priorForCtx?.ticketId ? { ticketId: priorForCtx.ticketId } : {}),
      ...(ticketGoal ? { ticketGoal: String(ticketGoal).slice(0, 2000) } : {}),
      ...(prUrl ? { prUrl } : {}),
      changedFiles,
      ...(diffSummary ? { diffSummary } : {}),
      commenter: commenterKind,
      ...(commenterUser ? { commenterLogin: commenterUser } : {}),
    },
  });
  log.info("review", "Read the review", {
    kind: isConflict ? "conflict" : "comment",
    commenter: commenterKind,
    decision:
      decision.label === "ready_to_code"
        ? "can fix it"
        : decision.label === "needs_you"
          ? "needs your decision"
          : "noise",
  });

  if (decision.label === "needs_you") {
    const prior = prUrl
      ? latestJobByPrUrl({ jobs: await memory.listJobs(), prUrl })
      : undefined;
    const ticketId = prior?.ticketId;
    const ask = `Review needs input: ${reviewCommentExcerpt(comment, 400)}`;
    // Persist needs_you so Telegram replies/buttons can resume (F7).
    await memory.saveJob({
      eventId: `review-needs-you-${commentId || Date.now()}`,
      status: "needs_you",
      detail: ask,
      createdAt: new Date().toISOString(),
      ...(ticketId ? { ticketId } : {}),
      repoUrl: prior?.repoUrl || repoUrl,
      branch: prior?.branch || branch,
      ...(prior?.agentId || agentIdFromEvent
        ? { agentId: prior?.agentId || agentIdFromEvent }
        : {}),
      ...(prior?.agentUrl ? { agentUrl: prior.agentUrl } : {}),
    });
    const reviewPing = buildReviewActivityNotify({
      kind: "needs_input",
      ...(ticketId ? { ticketId } : {}),
      ...(prUrl ? { prUrl } : {}),
      ...(prior?.repoUrl || repoUrl
        ? { repoUrl: prior?.repoUrl || repoUrl }
        : {}),
      ...(prior?.agentUrl ? { agentUrl: prior.agentUrl } : {}),
      comment,
      ...(commenterUser ? { commenterUser } : {}),
    });
    const ping = buildNeedsYouNotify({
      ...(ticketId ? { ticketId } : {}),
      ask,
      taskPreview: prior?.summary || prior?.blurb || reviewCommentExcerpt(comment, 200),
      ...(prior?.summary ? { summary: prior.summary } : {}),
      ...(prior?.blurb ? { context: prior.blurb } : {}),
      ...(prior?.repoUrl || repoUrl
        ? { repoUrl: prior?.repoUrl || repoUrl }
        : {}),
      ...(prior?.agentUrl ? { agentUrl: prior.agentUrl } : {}),
      ...(prUrl ? { prUrl } : {}),
    });
    if (!ticketId) {
      log.warn("review", "needs_you without ticketId — buttons will be omitted", {
        prUrl: prUrl ?? null,
      });
    }
    await routeAttention({
      judge,
      notifier,
      outcome: "needs_you",
      priority: decision.priority,
      title: reviewPing.title,
      body: reviewPing.body,
      bodyIsHtml: true,
      choices: ping.choices,
      scope: "review",
      ...(ticketId ? { ticketId, who: ticketId } : {}),
    });
    return { status: "needs_you" };
  }

  if (decision.label !== "ready_to_code") {
    log.info("review", "Ignoring noise — coder not called");
    const noisePing = buildReviewActivityNotify({
      kind: "noise",
      ...(prUrl ? { prUrl } : {}),
      repoUrl,
      comment,
      ...(commenterUser ? { commenterUser } : {}),
    });
    await routeAttention({
      judge,
      notifier,
      outcome: "ignored_noise",
      priority: decision.priority,
      title: noisePing.title,
      body: noisePing.body,
      bodyIsHtml: true,
      scope: "review",
    });
    return { status: "ignored_noise" };
  }

  if (prUrl) {
    const merge = await getMergeState({ prUrl });
    if (!merge || merge.state !== "open") {
      log.warn("review", "Skipping follow-up — pull request is not open", {
        prUrl,
        state: merge?.state ?? "missing",
      });
      return { status: "skipped_closed_pr", detail: prUrl };
    }
  }

  const fromMemory = prUrl
    ? findJobByPrUrl({ jobs: await memory.listJobs(), prUrl })
    : undefined;
  const stackHit = prUrl
    ? await (await import("./stackedPrs.ts")).findStackedPrLayerByPrUrl(prUrl)
    : null;
  const agentId =
    agentIdFromEvent ||
    stackHit?.layer.agentId ||
    fromMemory?.agentId;
  const followBranch =
    stackHit?.layer.branch || fromMemory?.branch || branch;
  const followRepo = stackHit?.stack.repoUrl || repoUrl;

  const latestAny = prUrl
    ? latestJobByPrUrl({ jobs: await memory.listJobs(), prUrl })
    : undefined;
  if (latestAny?.status === "running") {
    log.info("review", "Attaching follow-up to active coding run", {
      ticket: latestAny.ticketId ?? null,
      prUrl: prUrl ?? null,
    });
  }

  const ticketIdForRun = latestAny?.ticketId;
  if (ticketIdForRun) {
    await memory.saveJob({
      eventId: `review-running-${commentId || Date.now()}`,
      status: "running",
      detail: isConflict
        ? "Resolving merge conflicts from review"
        : `Review follow-up: ${comment.slice(0, 200)}`,
      createdAt: new Date().toISOString(),
      ticketId: ticketIdForRun,
      repoUrl: followRepo,
      branch: followBranch,
      ...(agentId ? { agentId } : {}),
      ...(priorForCtx?.agentUrl ? { agentUrl: priorForCtx.agentUrl } : {}),
    });
  }

  log.info(
    "review",
    isConflict
      ? "Asking the coder to resolve merge conflicts"
      : "Asking the coder to address the review",
    {
      prUrl: prUrl ?? null,
      hasAgent: Boolean(agentId),
      kind: isConflict ? "conflict" : "comment",
      ...(stackHit
        ? {
            stackTicket: stackHit.stack.ticketId,
            stackedPrLayer: stackHit.layer.index,
          }
        : {}),
    },
  );

  const followResult = await postPrCoderFollowUp({
    memory,
    coder,
    source: "review",
    eventTag: commentId || (isConflict ? "conflict" : "comment"),
    ...(latestAny?.ticketId ? { ticketId: latestAny.ticketId } : {}),
    followUp: {
      repoUrl: followRepo,
      branch: followBranch,
      comment,
      ...(agentId ? { agentId } : {}),
      ...(prUrl ? { prUrl } : {}),
    },
  });

  if (!followResult.ok) {
    return handleReviewPostPrCapExceeded({
      memory,
      notifier,
      judge,
      priority: decision.priority,
      used: followResult.used,
      cap: followResult.cap,
      commentId,
      comment,
      prUrl,
      followRepo,
      followBranch,
      agentId,
      ticketId: latestAny?.ticketId,
      priorForCtx,
    });
  }

  if (ticketIdForRun && prUrl) {
    const openedPr = followResult.prUrl || prUrl;
    await memory.saveJob({
      eventId: `review-pr-done-${commentId || Date.now()}`,
      status: "pr_opened",
      detail: openedPr.trim(),
      createdAt: new Date().toISOString(),
      ticketId: ticketIdForRun,
      repoUrl: followRepo,
      branch: followBranch,
      ...(agentId ? { agentId } : {}),
      ...(priorForCtx?.agentUrl ? { agentUrl: priorForCtx.agentUrl } : {}),
    });
  }

  // Recurring valid nits → factory lessons (best-effort; never blocks follow-up).
  if (!isConflict) {
    void maybeAppendReviewLesson({
      comment,
      ...(priorForCtx?.ticketId ? { ticketId: priorForCtx.ticketId } : {}),
      ...(prUrl ? { prUrl } : {}),
    }).catch(() => {
      /* ignore */
    });
  }

  const ticketForPing =
    stackHit?.stack.ticketId || ticketIdForRun || latestAny?.ticketId;
  const activityPing = buildReviewActivityNotify({
    kind: isConflict ? "conflict" : "addressed",
    ...(ticketForPing ? { ticketId: ticketForPing } : {}),
    ...(prUrl ? { prUrl } : { repoUrl: followRepo }),
    repoUrl: followRepo,
    comment,
    ...(commenterUser ? { commenterUser } : {}),
    ...(stackHit
      ? {
          stackLabel: `${stackHit.stack.ticketId} · layer ${stackHit.layer.index}/${stackHit.stack.layers.length}`,
        }
      : {}),
  });
  // Stack layer fixes are our job — keep the human out of the loop unless Judge says now.
  const judgment = await routeAttention({
    judge,
    notifier,
    outcome: "review_addressed",
    priority: decision.priority,
    title: activityPing.title,
    body: activityPing.body,
    bodyIsHtml: true,
    scope: "review",
    ...(ticketForPing ? { ticketId: ticketForPing, who: ticketForPing } : {}),
  });
  log.info("review", "Review follow-up finished", {
    willPing: judgment.action,
    why: judgment.reason,
    kind: isConflict ? "conflict" : "comment",
    stackAware: Boolean(stackHit),
  });

  return {
    status: isConflict ? "conflicts_followed_up" : "followed_up",
  };
}
