import {
  deriveAcceptanceCriteria,
  formatCriteriaFallbackSection,
} from "./acceptance.ts";

/** Build a DoD-passing fake PR body for demos. */
export function fakePrBody(task: string): string {
  return [
    "Opened by demo coder.",
    "",
    formatCriteriaFallbackSection(deriveAcceptanceCriteria(task)),
  ].join("\n");
}

/** Full fake startTask result (includes branch for CI followUp retries). */
export function fakeStartTaskResult({
  task,
  prNumber = 1,
  branch = "agent/demo",
}: {
  task: string;
  prNumber?: number;
  branch?: string;
}) {
  return {
    prUrl: `https://github.com/example/test/pull/${prNumber}`,
    prBody: fakePrBody(task),
    branch,
  };
}
