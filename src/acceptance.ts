/**
 * Acceptance criteria helpers for PR Readiness Check / PR bodies.
 * Coverage is content-based: criteria text must appear somewhere in the body.
 * We do not require a heading named "Acceptance" — repos use Test plan, Checklist, etc.
 */

/** Bullets under ## Done when (with or without checkboxes). */
function criteriaFromDoneWhenSection(task: string): string[] {
  const m = task.match(/^##\s*Done when\b([\s\S]*?)(?=\n##\s|\n#\s|$)/i);
  // Also accept "Done when" sections not at column 0 (ticket title lines above).
  const section =
    m ??
    task.match(/\n##\s*Done when\b([\s\S]*?)(?=\n##\s|\n#\s|$)/i);
  if (!section?.[1]) return [];
  return section[1]
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^[-*]\s+/.test(line))
    .map((line) =>
      line
        .replace(/^[-*]\s+/, "")
        .replace(/^\[[ x]\]\s+/i, "")
        .trim(),
    )
    .filter(Boolean);
}

/** Pull explicit criteria from a ticket, or fall back to the whole task. */
export function deriveAcceptanceCriteria(task: string): string[] {
  const lines = task
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const marked = lines
    .map((line) => {
      const ac = line.match(/^AC:\s*(.+)$/i);
      if (ac) return ac[1].trim();
      const box = line.match(/^- \[[ x]\]\s*(.+)$/i);
      if (box) return box[1].trim();
      return null;
    })
    .filter((line): line is string => Boolean(line));

  if (marked.length > 0) return marked;

  const doneWhen = criteriaFromDoneWhenSection(task);
  if (doneWhen.length > 0) return doneWhen;

  return task.trim() ? [task.trim()] : [];
}

/**
 * Fallback block we append only when the repo template (or draft body)
 * does not already mention the criteria. Intentionally labeled as agent-owned
 * so we do not pretend every repo uses "## Acceptance".
 */
export function formatCriteriaFallbackSection(criteria: string[]): string {
  const items = criteria.map((c) => `- [x] ${c}`).join("\n");
  return `## Agent verification\n${items}`;
}

/** @deprecated alias — prefer formatCriteriaFallbackSection */
export function formatAcceptanceSection(criteria: string[]): string {
  return formatCriteriaFallbackSection(criteria);
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * True when every criterion's text appears in the PR body (any section name).
 */
export function prBodyCoversCriteria({
  prBody,
  criteria,
}: {
  prBody: string;
  criteria: string[];
}): boolean {
  if (criteria.length === 0) return false;
  const haystack = normalize(prBody);
  return criteria.every((c) => haystack.includes(normalize(c)));
}

/** @deprecated alias — prefer prBodyCoversCriteria */
export function prBodyCoversAcceptance(input: {
  prBody: string;
  criteria: string[];
}): boolean {
  return prBodyCoversCriteria(input);
}
