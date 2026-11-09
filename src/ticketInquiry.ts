/**
 * Read-only sidecar inquiry for the Notifier manager desk.
 * Gathers job / PR / stack facts without calling coder.steer on the live agent.
 */
import { z } from "zod";
import {
  findOpenPrForTicket,
  resolvePrUrlFromJobDetail,
} from "./githubDeskOps.ts";
import { listPullRequestComments } from "./githubReviews.ts";
import { isStaleJob, latestByTicketId } from "./jobState.ts";
import { log } from "./log.ts";
import { managerLlmObject } from "./managerLlm.ts";
import type { JobRecord } from "./ports.ts";
import { isGitHubPrUrl } from "./postPrAutomatedCap.ts";
import { fetchPrReviewContext } from "./qualityGate.ts";

export type TicketInquiryFacts = {
  ticketId: string;
  status?: string;
  summary?: string;
  blurb?: string;
  branch?: string;
  prUrl?: string;
  agentUrl?: string;
  agentId?: string;
  repoUrl?: string;
  detailPreview?: string;
  prTitle?: string;
  prBodyPreview?: string;
  prFiles?: string[];
  /** GitHub PR state (open/closed) + merged flag as text. */
  prState?: string;
  /** Short recent human/bot review digest. */
  reviewSummary?: string;
  stackNote?: string;
};

/** Jobs that are reasonable desk targets for pick-which / questions. */
export function deskCandidateJobs(jobs: JobRecord[]): JobRecord[] {
  const latest = [...latestByTicketId(jobs).values()].filter((j) => j.ticketId);
  const rank = (j: JobRecord) => {
    if (j.status === "needs_you") return 0;
    if (j.status === "running" && !isStaleJob(j)) return 1;
    if (j.status === "queued" && !isStaleJob(j)) return 2;
    if (j.status === "pr_opened" || j.status === "pr_paused") return 3;
    return 9;
  };
  return latest
    .filter((j) => rank(j) < 9)
    .sort((a, b) => rank(a) - rank(b) || (a.ticketId ?? "").localeCompare(b.ticketId ?? ""));
}

export function deskCandidateTicketIds(
  jobs: JobRecord[],
  briefTicketIds: string[] = [],
): string[] {
  const fromJobs = deskCandidateJobs(jobs).map((j) => j.ticketId!);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of [...fromJobs, ...briefTicketIds]) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out.slice(0, 8);
}

/** True when we barely know the ticket — desk should offer follow-up choices. */
export function inquiryFactsAreThin(facts: TicketInquiryFacts): boolean {
  const richBits = [
    facts.summary,
    facts.blurb,
    facts.prTitle,
    facts.prBodyPreview,
    facts.reviewSummary,
  ].filter((s) => Boolean(s?.trim()));
  return richBits.length < 2;
}

export async function buildTicketInquiry(input: {
  ticketId: string;
  jobs: JobRecord[];
  /** Optional stack one-liner already summarized for asks. */
  stackNote?: string;
  fetchPr?: typeof fetchPrReviewContext;
  listReviews?: typeof listPullRequestComments;
}): Promise<TicketInquiryFacts> {
  const latest = latestByTicketId(input.jobs).get(input.ticketId);
  let prUrl =
    resolvePrUrlFromJobDetail(latest?.detail) ??
    (latest &&
    (latest.status === "pr_opened" || latest.status === "pr_paused") &&
    isGitHubPrUrl(latest.detail)
      ? latest.detail.trim()
      : undefined);

  // Factory often knows the branch/repo but lost the PR URL — look it up.
  if (!prUrl) {
    try {
      const found = await findOpenPrForTicket({
        ticketId: input.ticketId,
        ...(latest?.repoUrl ? { repoUrl: latest.repoUrl } : {}),
      });
      if (found) prUrl = found.prUrl;
    } catch (error) {
      log.warn("ticket-inquiry", "Open PR lookup failed", {
        ticket: input.ticketId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const facts: TicketInquiryFacts = {
    ticketId: input.ticketId,
    ...(latest?.status ? { status: latest.status } : {}),
    ...(latest?.summary ? { summary: latest.summary } : {}),
    ...(latest?.blurb ? { blurb: latest.blurb } : {}),
    ...(latest?.branch ? { branch: latest.branch } : {}),
    ...(prUrl ? { prUrl } : {}),
    ...(latest?.agentUrl ? { agentUrl: latest.agentUrl } : {}),
    ...(latest?.agentId ? { agentId: latest.agentId } : {}),
    ...(latest?.repoUrl ? { repoUrl: latest.repoUrl } : {}),
    ...(latest?.detail
      ? {
          // Prefer not to dump stale Setup blocked walls into chat context.
          detailPreview: /##\s*Setup blocked\b/i.test(latest.detail)
            ? latest.detail
                .replace(/\s+/g, " ")
                .replace(/What happened[\s\S]*?(?=What you should do|$)/i, "")
                .slice(0, 220)
            : latest.detail.replace(/\s+/g, " ").slice(0, 400),
        }
      : {}),
    ...(input.stackNote ? { stackNote: input.stackNote } : {}),
  };

  if (!prUrl) return facts;

  const fetchPr = input.fetchPr ?? fetchPrReviewContext;
  const listReviews = input.listReviews ?? listPullRequestComments;

  try {
    const [ctx, comments] = await Promise.all([
      fetchPr(prUrl),
      listReviews({ prUrl }).catch(() => []),
    ]);
    const recent = comments
      .slice()
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .slice(-5)
      .map(
        (c) =>
          `${c.user} (${c.kind}): ${c.body.replace(/\s+/g, " ").slice(0, 160)}`,
      );
    const stateBits = [
      ctx.state,
      typeof ctx.merged === "boolean"
        ? ctx.merged
          ? "merged"
          : "not-merged"
        : null,
    ].filter(Boolean);

    return {
      ...facts,
      ...(ctx.title ? { prTitle: ctx.title } : {}),
      ...(ctx.body
        ? { prBodyPreview: ctx.body.replace(/\s+/g, " ").slice(0, 1200) }
        : {}),
      ...(ctx.files.length ? { prFiles: ctx.files.slice(0, 24) } : {}),
      ...(stateBits.length ? { prState: stateBits.join(", ") } : {}),
      ...(recent.length ? { reviewSummary: recent.join(" · ") } : {}),
    };
  } catch (error) {
    log.warn("ticket-inquiry", "PR context fetch failed", {
      ticket: input.ticketId,
      error: error instanceof Error ? error.message : String(error),
    });
    return facts;
  }
}

export function formatTicketInquiryFacts(facts: TicketInquiryFacts): string {
  const lines = [
    `Ticket: ${facts.ticketId}`,
    facts.status ? `Status: ${facts.status}` : null,
    facts.summary ? `Summary: ${facts.summary}` : null,
    facts.blurb ? `Blurb: ${facts.blurb}` : null,
    facts.branch ? `Branch: ${facts.branch}` : null,
    facts.prUrl ? `PR: ${facts.prUrl}` : null,
    facts.prState ? `PR state: ${facts.prState}` : null,
    facts.agentUrl ? `Agent: ${facts.agentUrl}` : null,
    facts.agentId ? `AgentId: ${facts.agentId}` : null,
    facts.repoUrl ? `Repo: ${facts.repoUrl}` : null,
    facts.prTitle ? `PR title: ${facts.prTitle}` : null,
    facts.prBodyPreview ? `PR body: ${facts.prBodyPreview}` : null,
    facts.prFiles?.length ? `Files: ${facts.prFiles.join(", ")}` : null,
    facts.reviewSummary ? `Recent reviews: ${facts.reviewSummary}` : null,
    facts.detailPreview ? `Job detail: ${facts.detailPreview}` : null,
    facts.stackNote ? `Stack: ${facts.stackNote}` : null,
  ].filter(Boolean);
  return lines.join("\n");
}

/** Deterministic fallback when Manager LLM is unavailable (tests / outages). */
export function formatInquiryFallback(input: {
  question: string;
  facts: TicketInquiryFacts;
}): string {
  const statusBits = [
    input.facts.status,
    input.facts.prState ? `PR ${input.facts.prState}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const answerBits = [
    input.facts.summary || input.facts.prTitle || null,
    input.facts.blurb || input.facts.prBodyPreview?.slice(0, 200) || null,
    input.facts.prUrl ? `PR: ${input.facts.prUrl}` : null,
    input.facts.agentUrl ? `Agent: ${input.facts.agentUrl}` : null,
    input.facts.reviewSummary
      ? `Reviews: ${input.facts.reviewSummary.slice(0, 180)}`
      : null,
  ].filter(Boolean);
  const note =
    [input.facts.ticketId, answerBits.join(" "), statusBits]
      .filter(Boolean)
      .join(" · ") || `On file for ${input.facts.ticketId}.`;
  const doLine = input.facts.prUrl
    ? "Open the PR, or say what you want next."
    : "Say what you want next, or tap Retry if blocked.";
  return `${note.slice(0, 160)}\n\n${doLine}`;
}

const AnswerSchema = z.object({
  reply: z.string(),
});

/**
 * Manager composes a phone-friendly answer from read-only inquiry facts.
 * Never touches the coding agent.
 */
export async function answerTicketQuestion(input: {
  question: string;
  facts: TicketInquiryFacts;
  draftReply?: string;
}): Promise<string> {
  if (
    process.env.VITEST === "true" &&
    process.env.AGENT_SDLC_FORCE_TICKET_INQUIRY !== "1"
  ) {
    return (
      input.draftReply?.trim() ||
      formatInquiryFallback({
        question: input.question,
        facts: input.facts,
      })
    );
  }

  try {
    const object = await managerLlmObject({
      system: [
        "You are the factory manager chatting on Telegram — same voice as Cursor chat.",
        "Use only the inquiry facts. Do not invent PR links or status.",
        "If facts are thin, say what you know in one short line.",
        "1–3 short natural sentences. No HTML. No markdown # headings. No Answer/Status/Next/Do/Note labels.",
        "If they need to do something, end with one imperative sentence.",
        "If a PR URL is in the facts, mention it — never ask them to paste a URL you already have.",
        "Stay on this one ticket. Total under ~280 characters.",
        "Return JSON { reply }.",
      ].join("\n"),
      schema: AnswerSchema,
      user: [
        `Question: ${input.question.trim()}`,
        "",
        "Inquiry facts:",
        formatTicketInquiryFacts(input.facts),
        input.draftReply?.trim()
          ? `\nDraft (may refine):\n${input.draftReply.trim()}`
          : "",
      ].join("\n"),
    });
    return object.reply.trim() || formatInquiryFallback(input);
  } catch (error) {
    log.warn("ticket-inquiry", "Answer LLM failed — using fallback", {
      ticket: input.facts.ticketId,
      error: error instanceof Error ? error.message : String(error),
    });
    return (
      input.draftReply?.trim() ||
      formatInquiryFallback({
        question: input.question,
        facts: input.facts,
      })
    );
  }
}
