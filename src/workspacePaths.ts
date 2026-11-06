import path from "node:path";

/** Override with AGENT_SDLC_DATA_DIR in tests so runs do not touch the real `.data/`. */
export function dataRoot() {
  return (
    process.env.AGENT_SDLC_DATA_DIR?.trim() ||
    path.join(process.cwd(), ".data")
  );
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
