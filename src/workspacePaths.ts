import path from "node:path";

export type RuntimeEnv = "dev" | "production";

/**
 * Which data set this process owns.
 * `AGENT_SDLC_ENV` wins. Otherwise `INNGEST_DEV` means this machine is dev,
 * and a deploy without that variable is production.
 */
export function runtimeEnv(): RuntimeEnv {
  const explicit = process.env.AGENT_SDLC_ENV?.trim().toLowerCase();
  if (explicit === "dev" || explicit === "development") return "dev";
  if (explicit === "production" || explicit === "prod") return "production";
  return process.env.INNGEST_DEV?.trim() ? "dev" : "production";
}

/**
 * Dev and production never share a directory.
 * `AGENT_SDLC_DATA_DIR` is an explicit override (tests) and is not split again.
 */
export function dataRoot() {
  const override = process.env.AGENT_SDLC_DATA_DIR?.trim();
  if (override) return override;
  return path.join(process.cwd(), ".data", runtimeEnv());
}

export function workspacesDir() {
  return path.join(dataRoot(), "workspaces");
}

export function activePath() {
  return path.join(dataRoot(), "active.json");
}

export function workspaceDir(id: string) {
  return path.join(workspacesDir(), id);
}

export function workspaceConfigPath(id: string) {
  return path.join(workspaceDir(id), "config.json");
}

export function workspaceJobsPath(id: string) {
  return path.join(workspaceDir(id), "jobs.json");
}

export function workspaceReviewSeenPath(id: string) {
  return path.join(workspaceDir(id), "review-seen.json");
}

export function workspaceBudgetPath(id: string) {
  return path.join(workspaceDir(id), "budget.json");
}
