/**
 * Pre-PR verify contract — light vs heavy bands + PR Verification section.
 */
import type { Priority } from "./ports.ts";

export type VerifyBand = "light" | "heavy";

const DOCS_HINT =
  /\b(docs?\/|\.md\b|readme|usage\.md|how_to_run|continuity|stress_uc1|mcp_and_plugs|typo|whitespace|copy|wording)\b/i;

/** Pick verify depth from ticket text + Jev priority. */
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

/** Instructions appended to the coder brief. */
export function formatVerifyBrief(band: VerifyBand): string {
  if (band === "light") {
    return [
      "## Verify band: light (docs / low risk)",
      "Before opening the PR:",
      "1. Re-read every file you changed.",
      "2. Confirm the change matches the ticket (nothing extra).",
      "3. Fill the PR body ## Verification section with what you checked (files + one sentence).",
      "You do not need a full test suite for this ticket.",
    ].join("\n");
  }
  return [
    "## Verify band: heavy (code / higher risk)",
    "Before opening the PR — run matt-pocock-code-review on your own work (you stay in this loop; do not ask the human):",
    "1. Run the project’s normal checks (`npm test` / `npx vitest run` / typecheck — whatever this repo uses).",
    "2. Spec axis: does the diff match the ticket and acceptance criteria? Fix until yes.",
    "3. Standards axis: match repo coding docs if present; otherwise avoid Fowler smells (long methods, shotgun surgery, etc.). Fix until yes.",
    "4. Only when Spec + Standards are clean AND checks pass: open the PR.",
    "5. Fill ## Verification with commands + Spec/Standards self-check summary.",
    "Do not open the PR until that review loop is clean. Do not ping the human for review findings — fix them yourself.",
  ].join("\n");
}

/** Template the coder must include in the PR body. */
export function formatVerificationSectionTemplate(band: VerifyBand): string {
  if (band === "light") {
    return [
      "## Verification",
      "- Band: light",
      "- Checked files: (list)",
      "- Result: (one sentence — matches ticket / no extras)",
    ].join("\n");
  }
  return [
    "## Verification",
    "- Band: heavy",
    "- Commands run: (e.g. `npx vitest run` → pass)",
    "- Diff self-check: (one sentence)",
  ].join("\n");
}

/** True when PR body has a Verification section with some content. */
export function prBodyHasVerification(prBody: string): boolean {
  const m = prBody.match(/##\s*Verification\b([\s\S]*?)(?=\n##\s|\n#\s|$)/i);
  if (!m) return false;
  const body = (m[1] ?? "").trim();
  if (body.length < 12) return false;
  // Reject empty template leftovers.
  if (/^\(?list\)?\s*$/i.test(body.replace(/[-*]\s*/g, "").trim())) {
    return false;
  }
  return true;
}
