/** Human-facing one-liner for job finish logs. */
export function jobStatusPlainLabel(status: string, detail?: string): string {
  if (status === "pr_opened") return "Pull request ready";
  if (status === "needs_you") {
    const d = detail ?? "";
    if (/^##\s*Setup blocked\b/im.test(d)) return "Blocked — fix setup, then retry";
    if (/^##\s*Grill(\s+round\s+\d+)?\b/im.test(d)) return "Grill — need your answers";
    return "Needs your decision";
  }
  if (status === "ignored_noise") return "Ignored as noise";
  if (status === "queued") return "Waiting in line";
  if (status === "paused_budget") return "Paused for budget";
  if (status === "ignored_duplicate") return "Skipped — already handled";
  return status;
}
