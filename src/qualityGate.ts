/**
 * Quality gate — fresh-context Manager LLM check after the Cloud Agent Coder
 * opens a PR (runs after PR Readiness Check). Not the coding agent grading itself.
 */
import { z } from "zod";
import { managerLlmObject } from "./managerLlm.ts";
import { githubApiFetch } from "./githubApi.ts";
import { resolveGithubToken } from "./githubAuth.ts";
import { log } from "./log.ts";
import type { VerifyBand } from "./verifyContract.ts";
import { skillPlaybookOrEmpty } from "./skillPlaybooks.ts";
import { cloudAgentStartCount } from "./cloudAgentLedger.ts";
import { recordCodeReviewRun } from "./skillProof.ts";

export const QualityGateReviewSchema = z.object({
  clean: z.boolean(),
  /** Spec-axis findings (ticket / acceptance mismatch). */
  specFindings: z.array(z.string()).default([]),
  /** Standards-axis findings (repo norms / smell baseline). */
  standardsFindings: z.array(z.string()).default([]),
  /** Short actionable findings; empty when clean. */
  findings: z.array(z.string()).default([]),
  summary: z.string(),
});

export type QualityGateReview = z.infer<typeof QualityGateReviewSchema>;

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
    const res = await githubApiFetch(`https://api.github.com${path}`, {
      token,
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

/** Fetch a short diff + file list for the quality-gate reviewer / desk inquiry. */
export async function fetchPrReviewContext(prUrl: string): Promise<{
  title: string;
  body: string;
  files: string[];
  diffExcerpt: string;
  /** GitHub PR state: open | closed. */
  state?: string;
  merged?: boolean;
}> {
  const parsed = parsePr(prUrl);
  if (!parsed) {
    return { title: "", body: "", files: [], diffExcerpt: "" };
  }
  const { owner, repo, number } = parsed;
  const pr = (await githubGetJson(
    `/repos/${owner}/${repo}/pulls/${number}`,
  )) as
    | {
        title?: string;
        body?: string | null;
        state?: string;
        merged?: boolean;
      }
    | undefined;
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
    ...(pr?.state ? { state: pr.state } : {}),
    ...(typeof pr?.merged === "boolean" ? { merged: pr.merged } : {}),
  };
}

function qualityGateSystem(band: VerifyBand): string {
  const playbook = skillPlaybookOrEmpty("matt-pocock-code-review").slice(0, 5000);
  return [
    "You are a quality-gate reviewer (fresh eyes). The coding agent already opened a PR.",
    "Run matt-pocock-code-review axes against this PR — Spec and Standards — then aggregate.",
    "Spec: does the diff match the ticket / acceptance / Verification claims?",
    "Standards: repo coding docs if present; otherwise Fowler smell baseline from the playbook (repo docs win).",
    "Do NOT demand style nits, rename churn, or unrelated refactors.",
    band === "light"
      ? "Verify band is light (docs/low risk): only flag wrong content, missing Verification, or ticket mismatch."
      : "Verify band is heavy: be strict on Spec + Standards; flag broken logic and dangerous mistakes.",
    "Return JSON: { clean, specFindings[], standardsFindings[], findings[], summary }.",
    "Populate findings as the combined actionable list (spec + standards).",
    "clean=true only when findings is empty.",
    "",
    "PLAYBOOK (matt-pocock-code-review):",
    playbook || "(playbook unavailable — still use Spec + Standards axes)",
  ].join("\n");
}

/**
 * Fresh-context quality gate. On Manager LLM failure, fail open with clean=false
 * and a soft finding so we retry rather than falsely ready-ping.
 */
export async function runQualityGate(input: {
  ticketId?: string;
  task: string;
  prUrl: string;
  verifyBand: VerifyBand;
  /** Stack layer scope note. */
  layerNote?: string;
}): Promise<QualityGateReview> {
  // Hermetic vitest: skip live Manager LLM unless forced (keeps runJob suites offline).
  if (
    process.env.VITEST === "true" &&
    process.env.AGENT_SDLC_FORCE_QUALITY_GATE !== "1"
  ) {
    return {
      clean: true,
      specFindings: [],
      standardsFindings: [],
      findings: [],
      summary: "vitest-skip",
    };
  }

  const ctx = await fetchPrReviewContext(input.prUrl);
  try {
    const object = await managerLlmObject({
      system: qualityGateSystem(input.verifyBand),
      schema: QualityGateReviewSchema,
      user: [
        input.ticketId ? `Ticket: ${input.ticketId}` : null,
        `Verify band: ${input.verifyBand}`,
        input.layerNote ? `Stack scope: ${input.layerNote}` : null,
        "Fixed point: PR base / merge-base (review the PR diff only).",
        "",
        "Ticket / task (Spec source):",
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
    const spec = (object.specFindings ?? []).map((f) => f.trim()).filter(Boolean);
    const standards = (object.standardsFindings ?? [])
      .map((f) => f.trim())
      .filter(Boolean);
    const combined = (object.findings ?? [])
      .map((f) => f.trim())
      .filter(Boolean);
    const findings =
      combined.length > 0
        ? combined
        : [...spec.map((f) => `Spec: ${f}`), ...standards.map((f) => `Standards: ${f}`)];
    const clean =
      object.clean &&
      findings.length === 0 &&
      spec.length === 0 &&
      standards.length === 0;
    log.info("quality-gate", "Quality gate finished", {
      ticket: input.ticketId ?? null,
      clean,
      findings: findings.length,
      spec: spec.length,
      standards: standards.length,
    });
    await rememberCodeReview(input.ticketId);
    return {
      clean,
      specFindings: spec,
      standardsFindings: standards,
      findings,
      summary: object.summary?.trim() || (clean ? "clean" : "needs fixes"),
    };
  } catch (error) {
    const err = error instanceof Error ? error.message : String(error);
    log.warn("quality-gate", "Quality gate Manager LLM unavailable", {
      err: err.slice(0, 160),
    });
    await rememberCodeReview(input.ticketId);
    return {
      clean: false,
      specFindings: [],
      standardsFindings: [],
      findings: [
        `Quality gate unavailable (${err.slice(0, 120)}). Re-check Verification and ticket match, then update the PR.`,
      ],
      summary: "quality-gate-unavailable",
    };
  }
}

async function rememberCodeReview(ticketId: string | undefined): Promise<void> {
  if (!ticketId) return;
  try {
    await recordCodeReviewRun(ticketId, await cloudAgentStartCount(ticketId));
  } catch (error) {
    log.error("quality-gate", "Could not save the code-review row", {
      ticket: ticketId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Comment pushed to the coder when the quality gate finds issues. */
export function formatQualityGateFollowUp(review: QualityGateReview): string {
  const spec = (review.specFindings ?? []).map((f) => f.trim()).filter(Boolean);
  const standards = (review.standardsFindings ?? [])
    .map((f) => f.trim())
    .filter(Boolean);
  const combined = (review.findings ?? []).map((f) => f.trim()).filter(Boolean);
  const lines: string[] = [
    "Post-PR quality gate (Spec + Standards on this PR diff) found issues.",
    "Fix on this same branch/PR. Do not open a second PR.",
    "",
    review.summary,
    "",
  ];
  if (spec.length) {
    lines.push("Spec axis:");
    lines.push(...spec.map((f, i) => `${i + 1}. ${f}`));
    lines.push("");
  }
  if (standards.length) {
    lines.push("Standards axis:");
    lines.push(...standards.map((f, i) => `${i + 1}. ${f}`));
    lines.push("");
  }
  if (combined.length && !spec.length && !standards.length) {
    lines.push(...combined.map((f, i) => `${i + 1}. ${f}`));
    lines.push("");
  }
  lines.push(
    "Re-run self-checks, update ## Verification if needed, then stop.",
  );
  return lines.join("\n");
}
