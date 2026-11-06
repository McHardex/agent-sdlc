/**
 * One config surface for TrackerPort (tickets source).
 * Kind/label/Jira site fields may still seed from TRACKER_* env as deploy defaults.
 * Jira API token = workspace trackerSettings.apiToken (Operator UI).
 * GitHub Issues PAT = GITHUB_TOKEN env (machine-level) — not per-workspace.
 * No TRACKER_REPO lock — coding repo comes from the ticket/PR or workspace codingRepoUrl.
 */
export type TrackerKind = "github" | "jira" | "none";

export type TrackerSettings = {
  kind: TrackerKind;
  /** Label / filter for github issues (default agent). */
  label: string;
  /**
   * Jira API token when kind=jira (workspace-persisted via Operator UI).
   * Unused for GitHub Issues — that adapter reads GITHUB_TOKEN from env.
   */
  apiToken: string;
  /** Jira account email (kind=jira). */
  email: string;
  /** Jira site base URL (kind=jira). */
  baseUrl: string;
  /** Jira JQL (kind=jira). */
  query: string;
  /**
   * Fallback coding-repo URL when the ticket has no repoUrl:/repo:.
   * Mainly for Jira issues that are not git-native (not a global GitHub repo lock).
   */
  defaultRepoUrl: string;
};

export function emptyTrackerSettings(
  partial?: Partial<TrackerSettings>,
): TrackerSettings {
  return {
    kind: partial?.kind ?? "github",
    label: partial?.label?.trim() || "agent",
    apiToken: partial?.apiToken?.trim() ?? "",
    email: partial?.email?.trim() ?? "",
    baseUrl: partial?.baseUrl?.trim() ?? "",
    query: partial?.query?.trim() ?? "",
    defaultRepoUrl: partial?.defaultRepoUrl?.trim() ?? "",
  };
}

export function parseTrackerKind(raw: unknown): TrackerKind | null {
  const k = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (k === "github" || k === "jira" || k === "none") return k;
  return null;
}

export function trackerSettingsFromEnv(): TrackerSettings {
  const kind =
    parseTrackerKind(process.env.TRACKER) ??
    (process.env.TRACKER_BASE_URL?.trim() ? "jira" : "github");
  return emptyTrackerSettings({
    kind,
    label: process.env.TRACKER_LABEL?.trim() || "agent",
    // Jira token is workspace-only; GitHub uses GITHUB_TOKEN env.
    apiToken: "",
    email: process.env.TRACKER_EMAIL?.trim() || "",
    baseUrl: process.env.TRACKER_BASE_URL?.trim() || "",
    query: process.env.TRACKER_QUERY?.trim() || "",
    defaultRepoUrl: process.env.TRACKER_DEFAULT_REPO_URL?.trim() || "",
  });
}

export function mergeTrackerSettings(
  workspace: TrackerSettings,
  env: TrackerSettings = trackerSettingsFromEnv(),
): TrackerSettings {
  return emptyTrackerSettings({
    kind: workspace.kind || env.kind || "github",
    label: workspace.label.trim() || env.label || "agent",
    apiToken: workspace.apiToken.trim() || env.apiToken,
    email: workspace.email.trim() || env.email,
    baseUrl: workspace.baseUrl.trim() || env.baseUrl,
    query: workspace.query.trim() || env.query,
    defaultRepoUrl: workspace.defaultRepoUrl.trim() || env.defaultRepoUrl,
  });
}
