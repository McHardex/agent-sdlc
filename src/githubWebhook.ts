/**
 * GitHub webhook → Inngest events (tickets + review comments).
 * Primary when TICKET_INTAKE_WEBHOOK_SECRET is set; 15m poll remains backup (ticketIntakeWorker).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { inngest } from "./client.ts";
import {
  githubCodingRepoUrl,
  issueToTicket,
  parseOwnerRepo,
  type GithubIssue,
} from "./githubTracker.ts";
import { findJobByPrUrl, latestJobByPrUrl } from "./jobState.ts";
import { memory } from "./memory.ts";
import { isIgnorableReviewComment } from "./githubReviews.ts";
import {
  listSeenReviewCommentIds,
  markReviewCommentsSeen,
} from "./reviewSeen.ts";
import { getEffectiveSettings, isAcceptingWork } from "./workspace.ts";
import { log } from "./log.ts";

export function verifyGithubSignature({
  rawBody,
  signatureHeader,
  secret,
}: {
  rawBody: Buffer;
  signatureHeader: string | undefined;
  secret: string;
}): boolean {
  if (!signatureHeader?.startsWith("sha256=")) return false;
  const expected = `sha256=${createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex")}`;
  try {
    const a = Buffer.from(expected);
    const b = Buffer.from(signatureHeader);
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

let cachedAgentLabel = "agent";
/** Lowercase `owner/repo` from workspace codingRepoUrl (or TRACKER_DEFAULT_REPO_URL). */
let cachedCodingRepoFullName: string | null = null;

export async function refreshWebhookAgentLabel() {
  const settings = await getEffectiveSettings();
  cachedAgentLabel = settings.trackerLabel || "agent";
  const codingRepo = settings.codingRepoUrl.trim();
  if (codingRepo) {
    try {
      const { owner, repo } = parseOwnerRepo(codingRepo);
      cachedCodingRepoFullName = `${owner}/${repo}`.toLowerCase();
    } catch {
      cachedCodingRepoFullName = null;
    }
  } else {
    cachedCodingRepoFullName = null;
  }
  return cachedAgentLabel;
}

function webhookRepoAllowed(
  repositoryFullName: string | undefined,
): { allowed: boolean; detail: string } {
  const got = repositoryFullName?.trim().toLowerCase() ?? "";
  if (!cachedCodingRepoFullName) {
    return {
      allowed: false,
      detail: "skipped_no_coding_repo",
    };
  }
  if (!got) {
    return { allowed: false, detail: "repository missing" };
  }
  if (got !== cachedCodingRepoFullName) {
    return {
      allowed: false,
      detail: `skipped_wrong_repo (expected ${cachedCodingRepoFullName}, got ${got})`,
    };
  }
  return { allowed: true, detail: "" };
}

function agentLabel(): string {
  return cachedAgentLabel || process.env.TRACKER_LABEL?.trim() || "agent";
}

function issueHasAgentLabel(issue: {
  labels?: Array<{ name?: string } | string>;
}): boolean {
  const want = agentLabel().toLowerCase();
  return (issue.labels ?? []).some((label) => {
    const name = typeof label === "string" ? label : label.name;
    return name?.toLowerCase() === want;
  });
}

type SendFn = (events: Parameters<typeof inngest.send>[0]) => Promise<unknown>;

export async function handleGithubWebhookEvent({
  eventName,
  payload,
  send = (events) => inngest.send(events),
}: {
  eventName: string;
  payload: Record<string, unknown>;
  send?: SendFn;
}): Promise<{ handled: boolean; detail: string; eventIds?: string[] }> {
  if (eventName === "ping") {
    return { handled: true, detail: "pong" };
  }

  await refreshWebhookAgentLabel();

  if (!(await isAcceptingWork())) {
    log.info("github-webhook", "Ignoring event — workspace not running", {
      eventName,
    });
    return { handled: true, detail: "skipped_not_running" };
  }

  if (eventName === "issues") {
    return handleIssueEvent({ payload, send });
  }

  if (
    eventName === "issue_comment" ||
    eventName === "pull_request_review_comment" ||
    eventName === "pull_request_review"
  ) {
    return handleReviewEvent({ eventName, payload, send });
  }

  return { handled: false, detail: `ignored event ${eventName}` };
}

async function handleIssueEvent({
  payload,
  send,
}: {
  payload: Record<string, unknown>;
  send: SendFn;
}): Promise<{ handled: boolean; detail: string; eventIds?: string[] }> {
  const action = String(payload.action ?? "");
  const issue = payload.issue as GithubIssue | undefined;
  const repo = payload.repository as { full_name?: string } | undefined;
  if (!issue || issue.pull_request) {
    return { handled: false, detail: "not an issue" };
  }
  // Repo must match workspace codingRepoUrl (single-repo UC1).
  const fullName = repo?.full_name?.trim();
  const repoGate = webhookRepoAllowed(fullName);
  if (!repoGate.allowed) {
    log.info("github-webhook", "Ignoring issue event — repo out of scope", {
      fullName: fullName ?? "",
      detail: repoGate.detail,
    });
    return {
      handled: true,
      detail: repoGate.detail,
    };
  }

  const labelOk =
    action === "labeled"
      ? String(
          (payload.label as { name?: string } | undefined)?.name ?? "",
        ).toLowerCase() === agentLabel().toLowerCase()
      : issueHasAgentLabel(issue);

  const interesting =
    (action === "opened" ||
      action === "reopened" ||
      action === "labeled" ||
      action === "assigned") &&
    issue.state === "open" &&
    labelOk;

  if (!interesting) {
    return { handled: false, detail: `skip issues.${action}` };
  }

  const { owner, repo: name } = parseOwnerRepo(fullName);
  const ticket = issueToTicket({
    issue: {
      ...issue,
      html_url:
        issue.html_url ??
        `https://github.com/${fullName}/issues/${issue.number}`,
    },
    repoUrl: githubCodingRepoUrl(fullName),
    owner,
    repo: name,
  });

  log.info("github-webhook", "New ticket from GitHub", {
    ticket: ticket.id,
    title: ticket.title,
    action,
  });

  const sendResult = (await send({
    name: "worker/ticket.received",
    data: {
      text: `${ticket.id}: ${ticket.body}`,
      repoUrl: ticket.repoUrl,
      ticketId: ticket.id,
    },
  })) as { ids?: string[] };

  return {
    handled: true,
    detail: `ticket ${ticket.id}`,
    eventIds: sendResult.ids ?? [],
  };
}

async function handleReviewEvent({
  eventName,
  payload,
  send,
}: {
  eventName: string;
  payload: Record<string, unknown>;
  send: SendFn;
}): Promise<{ handled: boolean; detail: string; eventIds?: string[] }> {
  const action = String(payload.action ?? "");
  if (action && action !== "created" && action !== "submitted") {
    return { handled: false, detail: `skip ${eventName}.${action}` };
  }

  const repo = payload.repository as { full_name?: string } | undefined;
  const repoGate = webhookRepoAllowed(repo?.full_name);
  if (!repoGate.allowed) {
    log.info("github-webhook", "Ignoring review event — repo out of scope", {
      eventName,
      fullName: repo?.full_name ?? "",
      detail: repoGate.detail,
    });
    return {
      handled: true,
      detail: repoGate.detail,
    };
  }

  let commentBody = "";
  let commentId = "";
  let commentUser = "";
  let prUrl = "";
  let prNumber = 0;

  if (eventName === "pull_request_review_comment") {
    const comment = payload.comment as {
      id?: number;
      body?: string;
      user?: { login?: string };
    };
    const pr = payload.pull_request as {
      number?: number;
      html_url?: string;
      head?: { ref?: string };
    };
    commentBody = comment?.body ?? "";
    commentId = `review:${comment?.id ?? ""}`;
    commentUser = comment?.user?.login ?? "";
    prUrl = pr?.html_url ?? "";
    prNumber = pr?.number ?? 0;
  } else if (eventName === "issue_comment") {
    const issue = payload.issue as {
      number?: number;
      html_url?: string;
      pull_request?: unknown;
    };
    if (!issue?.pull_request) {
      return { handled: false, detail: "issue comment (not on a PR)" };
    }
    const comment = payload.comment as {
      id?: number;
      body?: string;
      user?: { login?: string };
    };
    commentBody = comment?.body ?? "";
    commentId = `issue:${comment?.id ?? ""}`;
    commentUser = comment?.user?.login ?? "";
    prNumber = issue.number ?? 0;
    prUrl =
      issue.html_url?.replace("/issues/", "/pull/") ??
      (repo?.full_name
        ? `https://github.com/${repo.full_name}/pull/${prNumber}`
        : "");
  } else if (eventName === "pull_request_review") {
    const review = payload.review as {
      id?: number;
      body?: string | null;
      user?: { login?: string };
      state?: string;
    };
    const pr = payload.pull_request as {
      number?: number;
      html_url?: string;
      head?: { ref?: string };
    };
    commentBody = (review?.body ?? "").trim();
    if (!commentBody) {
      return { handled: false, detail: "empty review body" };
    }
    commentId = `pr-review:${review?.id ?? ""}`;
    commentUser = review?.user?.login ?? "";
    prUrl = pr?.html_url ?? "";
    prNumber = pr?.number ?? 0;
  }

  if (!commentBody || !prUrl) {
    return { handled: false, detail: "missing comment or pr url" };
  }

  if (
    isIgnorableReviewComment({
      body: commentBody,
      user: commentUser,
    })
  ) {
    return { handled: false, detail: "ignored bot/self comment" };
  }

  const seen = await listSeenReviewCommentIds();
  if (seen.has(commentId)) {
    return { handled: false, detail: "already seen" };
  }

  const jobs = await memory.listJobs();
  const latest = latestJobByPrUrl({ jobs, prUrl });
  // Mark seen so we do not re-fire; do not wake the coder on paused/closed.
  if (latest?.status === "pr_paused") {
    await markReviewCommentsSeen([commentId]);
    return { handled: false, detail: "pr paused — no coder follow-up" };
  }
  if (latest?.status === "pr_closed") {
    await markReviewCommentsSeen([commentId]);
    return { handled: false, detail: "pr closed — no coder follow-up" };
  }

  const remembered = findJobByPrUrl({ jobs, prUrl });
  const repoUrl =
    remembered?.repoUrl ||
    (repo?.full_name ? githubCodingRepoUrl(repo.full_name) : "") ||
    "";
  const branch =
    remembered?.branch ||
    (
      payload.pull_request as { head?: { ref?: string } } | undefined
    )?.head?.ref ||
    "";

  if (!repoUrl || !branch) {
    log.warn("github-webhook", "Review comment but no branch in memory yet", {
      prUrl,
      prNumber,
    });
    return { handled: false, detail: "no branch for follow-up" };
  }

  log.info("github-webhook", "New review comment from GitHub", {
    prUrl,
    commentId,
    preview: commentBody.slice(0, 80),
  });

  const sendResult = (await send({
    name: "worker/review.received",
    data: {
      repoUrl,
      branch,
      comment: commentBody,
      prUrl,
      commentId,
      ...(remembered?.agentId ? { agentId: remembered.agentId } : {}),
      ...(commentUser ? { commenterUser: commentUser } : {}),
    },
  })) as { ids?: string[] };

  await markReviewCommentsSeen([commentId]);

  return {
    handled: true,
    detail: `review on PR #${prNumber}`,
    eventIds: sendResult.ids ?? [],
  };
}
