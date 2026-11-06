/** Human-facing one-liner for job finish logs. */
export function jobStatusPlainLabel(status: string): string {
  if (status === "pr_opened") return "Pull request ready";
  if (status === "needs_you") return "Needs your decision";
  if (status === "ignored_noise") return "Ignored as noise";
  if (status === "queued") return "Waiting in line";
  if (status === "paused_budget") return "Paused for budget";
  if (status === "ignored_duplicate") return "Skipped — already handled";
  return status;
}
