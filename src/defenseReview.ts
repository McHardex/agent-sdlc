/**
 * Defense review — fresh-context check after the coder opens a PR.
 * Uses Manager Ask (structured), not the coding agent grading itself.
 */
import { z } from "zod";
import { managerAskObject } from "./managerAsk.ts";
import { resolveGithubToken } from "./githubAuth.ts";
import { log } from "./log.ts";
import type { VerifyBand } from "./verifyContract.ts";

export const DefenseReviewSchema = z.object({
  clean: z.boolean(),
  /** Short actionable findings; empty when clean. */
  findings: z.array(z.string()).default([]),
  summary: z.string(),
});

export type DefenseReview = z.infer<typeof DefenseReviewSchema>;

async function githubGetJson(path: string): Promise<unknown | undefined> {
  let token: string;
  try {
    token = resolveGithubToken();
  } catch {
    return undefined;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8_000);
  try {
    const res = await fetch(`https://api.github.com${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: ctrl.signal,
    });
    if (!res.ok) return undefined;
    return res.json();
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

function parsePr(
  prUrl: string,
): { owner: string; repo: string; number: string } | null {
  const m = prUrl.match(
    /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/i,
  );
  if (!m) return null;
  return { owner: m[1]!, repo: m[2]!, number: m[3]! };
}

/** Fetch a short diff + file list for the defense reviewer. */
export async function fetchPrReviewContext(prUrl: string): Promise<{
  title: string;
  body: string;
  files: string[];
  diffExcerpt: string;
}> {
  const parsed = parsePr(prUrl);
  if (!parsed) {
    return { title: "", body: "", files: [], diffExcerpt: "" };
  }
  const { owner, repo, number } = parsed;
  const pr = (await githubGetJson(
    `/repos/${owner}/${repo}/pulls/${number}`,
  )) as { title?: string; body?: string | null } | undefined;
  const files = (await githubGetJson(
    `/repos/${owner}/${repo}/pulls/${number}/files?per_page=40`,
  )) as Array<{ filename?: string; patch?: string }> | undefined;

  const names = (files ?? [])
    .map((f) => f.filename)
    .filter((n): n is string => Boolean(n));
  const patches = (files ?? [])
    .slice(0, 12)
    .map((f) => {
      const patch = (f.patch ?? "").slice(0, 1200);
      return `### ${f.filename}\n${patch}`;
    })
    .join("\n\n");

  return {
    title: pr?.title?.trim() ?? "",
    body: (pr?.body ?? "").trim(),
    files: names,
    diffExcerpt: patches.slice(0, 14_000),
  };
}

const SYSTEM = [
  "You are a defense code reviewer (fresh eyes). The coding agent already opened a PR.",
  "Decide if this PR is clean enough to call ready for the human, or list concrete defects.",
  "Focus on: mismatches vs the ticket, missing verification evidence, broken logic, dangerous mistakes.",
  "Do NOT demand style nits, rename churn, or unrelated refactors.",
  "For light/docs bands: only flag wrong content, missing Verification, or ticket mismatch.",
  "Return JSON: { clean, findings[], summary }.",
  "clean=true only when findings is empty.",
].join("\n");

/**
 * Fresh-context defense review. On Ask failure, fail open with clean=false
 * and a soft finding so we retry rather than falsely ready-ping.
 */
export async function runDefenseReview(input: {
  ticketId?: string;
  task: string;
  prUrl: string;
  verifyBand: VerifyBand;
  /** Stack layer scope note. */
  layerNote?: string;
}): Promise<DefenseReview> {
  // Hermetic vitest: skip live Manager Ask unless forced (keeps runJob suites offline).
  if (
    process.env.VITEST === "true" &&
    process.env.AGENT_SDLC_FORCE_DEFENSE !== "1"
  ) {
    return { clean: true, findings: [], summary: "vitest-skip" };
  }

  const ctx = await fetchPrReviewContext(input.prUrl);
  try {
    const object = await managerAskObject({
      system: SYSTEM,
      schema: DefenseReviewSchema,
      user: [
        input.ticketId ? `Ticket: ${input.ticketId}` : null,
        `Verify band: ${input.verifyBand}`,
        input.layerNote ? `Stack scope: ${input.layerNote}` : null,
        "",
        "Ticket / task:",
        input.task.slice(0, 4000),
        "",
        `PR: ${input.prUrl}`,
        `Title: ${ctx.title}`,
        "",
        "PR body:",
        ctx.body.slice(0, 4000) || "(empty)",
        "",
        "Changed files:",
        ctx.files.join("\n") || "(unknown)",
        "",
        "Diff excerpt:",
        ctx.diffExcerpt || "(unavailable)",
      ]
        .filter(Boolean)
        .join("\n"),
    });
    const findings = (object.findings ?? []).map((f) => f.trim()).filter(Boolean);
    const clean = object.clean && findings.length === 0;
    log.info("defense", "Defense review finished", {
      ticket: input.ticketId ?? null,
      clean,
      findings: findings.length,
    });
    return {
      clean,
      findings,
      summary: object.summary?.trim() || (clean ? "clean" : "needs fixes"),
    };
  } catch (error) {
    const err = error instanceof Error ? error.message : String(error);
    log.warn("defense", "Defense Ask unavailable", { err: err.slice(0, 160) });
    return {
      clean: false,
      findings: [
        `Defense reviewer unavailable (${err.slice(0, 120)}). Re-check Verification and ticket match, then update the PR.`,
      ],
      summary: "defense-unavailable",
    };
  }
}

/** Comment pushed to the coder when defense finds issues. */
export function formatDefenseFollowUp(review: DefenseReview): string {
  return [
    "Defense review (fresh eyes) found issues before ready-for-review.",
    "Fix these on this same PR branch. Do not open a second PR.",
    "",
    review.summary,
    "",
    ...review.findings.map((f, i) => `${i + 1}. ${f}`),
    "",
    "Update the PR body ## Verification if needed, then stop.",
  ].join("\n");
}
