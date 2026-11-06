/**
 * Pre-PR verify contract — light vs heavy bands + PR Verification section.
 * Heavy band: required in-agent matt-pocock-code-review phase before open PR.
 * Light band: skip that phase. Post-PR Manager quality gate is separate (qualityGate.ts).
 */
import type { Priority } from "./ports.ts";
import { skillPlaybookOrEmpty } from "./skillPlaybooks.ts";

export type VerifyBand = "light" | "heavy";

const DOCS_HINT =
  /\b(docs?\/|\.md\b|readme|usage\.md|how_to_run|continuity|stress_uc1|mcp_and_plugs|typo|whitespace|copy|wording)\b/i;

/**
 * Pick verify depth from ticket text + Judge priority.
 * Judge P2 tickets are always light (no pre-PR Matt loop) even when the task touches code.
 */
export function pickVerifyBand(input: {
  task: string;
  priority?: Priority;
}): VerifyBand {
  const task = input.task.trim();
  const docsOnly =
    DOCS_HINT.test(task) &&
    !/\bsrc\/|\.ts\b|\.tsx\b|\.js\b|test suite|typecheck|implement\b/i.test(
      task,
    );
  if (docsOnly) return "light";
  if (input.priority === "P2") return "light";
  return "heavy";
}

/** Heavy tickets require the in-agent Matt Spec+Standards loop before open PR. */
export function requiresPrePrMattReview(band: VerifyBand): boolean {
  return band === "heavy";
}

/**
 * Instructions appended to the coder brief.
 * Heavy: required phase sequence with open-PR last (agent cannot skip).
 * Light: short self-check; Matt before-open skipped.
 */
export function formatVerifyBrief(band: VerifyBand): string {
  if (band === "light") {
    return [
      "## Verify band: light (docs / low risk)",
      "Skip the pre-PR matt-pocock-code-review phase for this ticket.",
      "Before opening the PR:",
      "1. Re-read every file you changed.",
      "2. Confirm the change matches the ticket (nothing extra).",
      "3. Fill the PR body ## Verification section with what you checked (files + one sentence).",
      "4. Open the PR (last step).",
      "You do not need a full test suite or Matt Spec/Standards loop for this ticket.",
    ].join("\n");
  }

  const playbook = skillPlaybookOrEmpty("matt-pocock-code-review").slice(0, 3500);

  return [
    "## Verify band: heavy — REQUIRED PHASE (do not skip)",
    "This is a required phase of your task sequence. You stay in this loop; do not ask the human.",
    "",
    "### Required sequence (open the PR only at the end)",
    "1. Implement the ticket on the branch.",
    "2. Run the project’s normal checks (`npm test` / `npx vitest run` / typecheck — whatever this repo uses). Fix until green.",
    "3. REQUIRED: Run the **matt-pocock-code-review** skill on your own diff (Spec + Standards axes).",
    "   - Fixed point: the branch you started from (usually `main` or the repo default). Review with `git diff <that-ref>...HEAD` (three-dot). Do not ask the human for a fixed point.",
    "   - Spec: does the diff match the ticket and acceptance criteria? Fix until yes.",
    "   - Standards: match repo coding docs if present; otherwise Fowler smell baseline from the playbook. Fix until yes.",
    "4. If the skill reports findings: fix them, re-run checks, re-run matt-pocock-code-review. Repeat until both axes are clean.",
    "5. Fill ## Verification with commands run + Spec/Standards summary.",
    "6. ONLY THEN — last step — open the pull request (host keeps autoCreatePR off until Matt is clean).",
    "",
    "Opening the PR is the final step of this sequence. Do not open the PR before the Matt review loop is clean.",
    "Do not ping the human for Spec/Standards findings — fix them yourself.",
    "",
    "### matt-pocock-code-review playbook (follow this process)",
    playbook ||
      "(playbook unavailable in brief — still run Spec + Standards on your diff before open)",
  ].join("\n");
}

/** Template the coder must include in the PR body. */
export function formatVerificationSectionTemplate(band: VerifyBand): string {
  if (band === "light") {
    return [
      "## Verification",
      "- Band: light",
      "- Pre-PR Matt review: skipped (light band)",
      "- Checked files: (list)",
      "- Result: (one sentence — matches ticket / no extras)",
    ].join("\n");
  }
  return [
    "## Verification",
    "- Band: heavy",
    "- Pre-PR Matt review: completed (Spec + Standards clean)",
    "- Commands run: (e.g. `npx vitest run` → pass)",
    "- Spec: (one sentence)",
    "- Standards: (one sentence)",
  ].join("\n");
}

function verificationSectionBody(prBody: string): string {
  const m = prBody.match(/##\s*Verification\b([\s\S]*?)(?=\n##\s|\n#\s|$)/i);
  return (m?.[1] ?? "").trim();
}

/** True when PR body has a Verification section with some content. */
export function prBodyHasVerification(prBody: string): boolean {
  const body = verificationSectionBody(prBody);
  if (body.length < 12) return false;
  // Reject empty template leftovers.
  if (/^\(?list\)?\s*$/i.test(body.replace(/[-*]\s*/g, "").trim())) {
    return false;
  }
  return true;
}

function heavyAxisLineFilled(line: string): boolean {
  const t = line.trim();
  return (
    t.length > 8 &&
    !/^\(?one sentence\)?$/i.test(t) &&
    !/^\.{3}$/.test(t) &&
    !/^\(e\.g\./i.test(t)
  );
}

/** Heavy band: Verification must show Matt Spec+Standards completion, not template placeholders. */
export function prBodyHasHeavyMattVerification(prBody: string): boolean {
  if (!prBodyHasVerification(prBody)) return false;
  const section = verificationSectionBody(prBody);

  const specLine = section.match(/^\s*[-*]?\s*spec\s*:\s*(.+)$/im)?.[1]?.trim() ?? "";
  const standardsLine =
    section.match(/^\s*[-*]?\s*standards\s*:\s*(.+)$/im)?.[1]?.trim() ?? "";
  if (heavyAxisLineFilled(specLine) && heavyAxisLineFilled(standardsLine)) {
    return true;
  }

  const lower = section.toLowerCase();
  const mentionsMattDone =
    /pre-?pr matt review:\s*completed/i.test(section) ||
    (/matt-pocock-code-review/i.test(lower) &&
      /\b(completed|clean|pass|both axes)\b/i.test(lower));
  if (
    mentionsMattDone &&
    /\bspec\b/i.test(lower) &&
    /\bstandards\b/i.test(lower) &&
    !/\(one sentence\)/i.test(section)
  ) {
    return true;
  }

  return false;
}
