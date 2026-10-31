/**
 * Named workspaces: one active at a time, plugs + memory per workspace.
 * Env = deploy defaults; workspace config overrides for the active profile.
 */
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";

export type RunState = "running" | "paused" | "stopped";

export type TrackerKind = "github" | "jira" | "none";
export type NotifierKind = "console" | "slack" | "webhook";
export type JevMode = "auto" | "rules";

export type WorkspaceConfig = {
  id: string;
  name: string;
  /** Single coding repo for this workspace (owner/name or https git URL). */
  codingRepoUrl: string;
  tracker: TrackerKind;
  trackerLabel: string;
  jiraBaseUrl: string;
  jiraEmail: string;
  jiraApiToken: string;
  jiraJql: string;
  notifier: NotifierKind;
  slackWebhookUrl: string;
  notifyWebhookUrl: string;
  cursorApiKey: string;
  jevApiKey: string;
  jevMode: JevMode;
  githubWebhookSecret: string;
  createdAt: string;
  updatedAt: string;
};

export type ActiveState = {
  workspaceId: string;
  runState: RunState;
};

const rootDir = path.join(process.cwd(), ".data");
const workspacesDir = path.join(rootDir, "workspaces");
const activePath = path.join(rootDir, "active.json");

function nowIso() {
  return new Date().toISOString();
}

function newId() {
  return randomBytes(4).toString("hex");
}

export function workspaceDir(id: string) {
  return path.join(workspacesDir, id);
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

function emptyConfig(
  partial: Partial<WorkspaceConfig> & { name: string },
): WorkspaceConfig {
  const id = partial.id ?? newId();
  const ts = nowIso();
  return {
    id,
    name: partial.name,
    codingRepoUrl: partial.codingRepoUrl ?? "",
    tracker: partial.tracker ?? "github",
    trackerLabel: partial.trackerLabel ?? "agent",
    jiraBaseUrl: partial.jiraBaseUrl ?? "",
    jiraEmail: partial.jiraEmail ?? "",
    jiraApiToken: partial.jiraApiToken ?? "",
    jiraJql: partial.jiraJql ?? "",
    notifier: partial.notifier ?? "console",
    slackWebhookUrl: partial.slackWebhookUrl ?? "",
    notifyWebhookUrl: partial.notifyWebhookUrl ?? "",
    cursorApiKey: partial.cursorApiKey ?? "",
    jevApiKey: partial.jevApiKey ?? "",
    jevMode: partial.jevMode ?? "auto",
    githubWebhookSecret: partial.githubWebhookSecret ?? "",
    createdAt: partial.createdAt ?? ts,
    updatedAt: ts,
  };
}

async function ensureDirs() {
  await mkdir(workspacesDir, { recursive: true });
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

async function writeJson(file: string, data: unknown) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2));
  await rename(tmp, file);
}

/** Migrate legacy flat `.data/jobs.json` into the default workspace once. */
async function migrateLegacyIfNeeded(defaultId: string) {
  const legacyJobs = path.join(rootDir, "jobs.json");
  const legacySeen = path.join(rootDir, "review-seen.json");
  const targetJobs = workspaceJobsPath(defaultId);
  const targetSeen = workspaceReviewSeenPath(defaultId);
  try {
    await readFile(targetJobs);
  } catch {
    try {
      const raw = await readFile(legacyJobs, "utf8");
      await writeFile(targetJobs, raw);
    } catch {
      // no legacy
    }
  }
  try {
    await readFile(targetSeen);
  } catch {
    try {
      const raw = await readFile(legacySeen, "utf8");
      await writeFile(targetSeen, raw);
    } catch {
      // no legacy
    }
  }
}

async function readActiveRaw(): Promise<ActiveState | null> {
  return readJson<ActiveState | null>(activePath, null);
}

export async function ensureDefaultWorkspace(): Promise<WorkspaceConfig> {
  await ensureDirs();
  const existing = await listWorkspaces();
  if (existing.length > 0) {
    const active = await readActiveRaw();
    const match = existing.find((w) => w.id === active?.workspaceId);
    if (match) {
      if (!active) {
        await writeJson(activePath, {
          workspaceId: match.id,
          runState: "stopped" as RunState,
        });
      }
      return match;
    }
    const first = existing[0]!;
    await writeJson(activePath, {
      workspaceId: first.id,
      runState: (active?.runState ?? "stopped") as RunState,
    });
    return first;
  }

  const codingRepoUrl =
    process.env.TRACKER_REPO?.trim()
      ? `https://github.com/${process.env.TRACKER_REPO.trim().replace(/\.git$/, "")}.git`
      : "";
  const created = emptyConfig({
    name: "default",
    codingRepoUrl,
    tracker: process.env.JIRA_BASE_URL?.trim() ? "jira" : "github",
    trackerLabel: process.env.TRACKER_LABEL?.trim() || "agent",
    jiraBaseUrl: process.env.JIRA_BASE_URL?.trim() || "",
    jiraEmail: process.env.JIRA_EMAIL?.trim() || "",
    jiraApiToken: process.env.JIRA_API_TOKEN?.trim() || "",
    jiraJql: process.env.JIRA_JQL?.trim() || "",
    notifier: process.env.SLACK_WEBHOOK_URL?.trim()
      ? "slack"
      : process.env.NOTIFY_WEBHOOK_URL?.trim()
        ? "webhook"
        : "console",
    slackWebhookUrl: process.env.SLACK_WEBHOOK_URL?.trim() || "",
    notifyWebhookUrl: process.env.NOTIFY_WEBHOOK_URL?.trim() || "",
  });
  await writeJson(workspaceConfigPath(created.id), created);
  await writeJson(workspaceJobsPath(created.id), []);
  await writeJson(workspaceReviewSeenPath(created.id), { ids: [] });
  await migrateLegacyIfNeeded(created.id);
  await writeJson(activePath, {
    workspaceId: created.id,
    runState: "stopped" as RunState,
  });
  return created;
}

export async function listWorkspaces(): Promise<WorkspaceConfig[]> {
  await ensureDirs();
  let names: string[] = [];
  try {
    names = await readdir(workspacesDir);
  } catch {
    return [];
  }
  const out: WorkspaceConfig[] = [];
  for (const name of names) {
    const cfg = await readJson<WorkspaceConfig | null>(
      workspaceConfigPath(name),
      null,
    );
    if (cfg?.id) out.push(cfg);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export async function getWorkspace(id: string): Promise<WorkspaceConfig | null> {
  return readJson<WorkspaceConfig | null>(workspaceConfigPath(id), null);
}

export async function createWorkspace(input: {
  name: string;
  codingRepoUrl?: string;
}): Promise<WorkspaceConfig> {
  await ensureDirs();
  const cfg = emptyConfig({
    name: input.name.trim() || "workspace",
    codingRepoUrl: input.codingRepoUrl?.trim() || "",
  });
  await writeJson(workspaceConfigPath(cfg.id), cfg);
  await writeJson(workspaceJobsPath(cfg.id), []);
  await writeJson(workspaceReviewSeenPath(cfg.id), { ids: [] });
  return cfg;
}

export async function updateWorkspace(
  id: string,
  patch: Partial<Omit<WorkspaceConfig, "id" | "createdAt">>,
): Promise<WorkspaceConfig> {
  const current = await getWorkspace(id);
  if (!current) throw new Error(`workspace not found: ${id}`);
  const next: WorkspaceConfig = {
    ...current,
    ...patch,
    id: current.id,
    createdAt: current.createdAt,
    updatedAt: nowIso(),
  };
  await writeJson(workspaceConfigPath(id), next);
  return next;
}

export async function getActive(): Promise<ActiveState> {
  await ensureDefaultWorkspace();
  const active = await readActiveRaw();
  if (active?.workspaceId) return active;
  const list = await listWorkspaces();
  const first = list[0];
  if (!first) throw new Error("no workspaces available");
  const fallback: ActiveState = {
    workspaceId: first.id,
    runState: "stopped",
  };
  await writeJson(activePath, fallback);
  return fallback;
}

export async function setActive(next: ActiveState): Promise<ActiveState> {
  const ws = await getWorkspace(next.workspaceId);
  if (!ws) throw new Error(`workspace not found: ${next.workspaceId}`);
  await writeJson(activePath, next);
  return next;
}

export async function setRunState(runState: RunState): Promise<ActiveState> {
  const active = await getActive();
  return setActive({ ...active, runState });
}

/** Activate a workspace; always stops acceptance first. */
export async function activateWorkspace(id: string): Promise<ActiveState> {
  return setActive({ workspaceId: id, runState: "stopped" });
}

export async function getActiveWorkspace(): Promise<WorkspaceConfig> {
  const active = await getActive();
  const ws = await getWorkspace(active.workspaceId);
  if (!ws) return ensureDefaultWorkspace();
  return ws;
}

export async function isAcceptingWork(): Promise<boolean> {
  const { runState } = await getActive();
  return runState === "running";
}

/** Public status: never include secret values. */
export function publicWorkspace(ws: WorkspaceConfig) {
  return {
    id: ws.id,
    name: ws.name,
    codingRepoUrl: ws.codingRepoUrl,
    tracker: ws.tracker,
    trackerLabel: ws.trackerLabel,
    jiraBaseUrl: ws.jiraBaseUrl,
    jiraEmail: ws.jiraEmail,
    jiraJql: ws.jiraJql,
    hasJiraApiToken: Boolean(ws.jiraApiToken.trim()),
    notifier: ws.notifier,
    hasSlackWebhook: Boolean(ws.slackWebhookUrl.trim()),
    hasNotifyWebhook: Boolean(ws.notifyWebhookUrl.trim()),
    hasCursorApiKey: Boolean(ws.cursorApiKey.trim()),
    hasJevApiKey: Boolean(ws.jevApiKey.trim()),
    jevMode: ws.jevMode,
    hasGithubWebhookSecret: Boolean(ws.githubWebhookSecret.trim()),
    createdAt: ws.createdAt,
    updatedAt: ws.updatedAt,
  };
}

/**
 * Effective settings for plugs: workspace overrides on top of env defaults.
 * Secrets: workspace field wins when non-empty.
 */
export async function getEffectiveSettings(): Promise<{
  workspace: WorkspaceConfig;
  runState: RunState;
  codingRepoUrl: string;
  tracker: TrackerKind;
  trackerLabel: string;
  jiraBaseUrl: string;
  jiraEmail: string;
  jiraApiToken: string;
  jiraJql: string;
  notifier: NotifierKind;
  slackWebhookUrl: string;
  notifyWebhookUrl: string;
  cursorApiKey: string;
  jevApiKey: string;
  jevMode: JevMode;
  githubWebhookSecret: string;
}> {
  const active = await getActive();
  const workspace = (await getWorkspace(active.workspaceId))!;
  const envCursor = process.env.CURSOR_API_KEY?.trim() || "";
  const envJev = process.env.JEV_API_KEY?.trim() || "";
  const envSlack = process.env.SLACK_WEBHOOK_URL?.trim() || "";
  const envNotify = process.env.NOTIFY_WEBHOOK_URL?.trim() || "";
  const envSecret = process.env.GITHUB_WEBHOOK_SECRET?.trim() || "";

  const codingRepoUrl =
    workspace.codingRepoUrl.trim() ||
    (process.env.TRACKER_REPO?.trim()
      ? `https://github.com/${process.env.TRACKER_REPO.trim().replace(/\.git$/, "")}.git`
      : "") ||
    process.env.JIRA_DEFAULT_REPO_URL?.trim() ||
    "";

  const tracker: TrackerKind =
    workspace.tracker ||
    (process.env.JIRA_BASE_URL?.trim() ? "jira" : "github");

  let notifier = workspace.notifier;
  if (
    notifier === "console" &&
    !workspace.slackWebhookUrl.trim() &&
    !workspace.notifyWebhookUrl.trim()
  ) {
    if (envSlack) notifier = "slack";
    else if (envNotify) notifier = "webhook";
  }

  return {
    workspace,
    runState: active.runState,
    codingRepoUrl,
    tracker,
    trackerLabel: workspace.trackerLabel.trim() || "agent",
    jiraBaseUrl: workspace.jiraBaseUrl.trim() || process.env.JIRA_BASE_URL?.trim() || "",
    jiraEmail: workspace.jiraEmail.trim() || process.env.JIRA_EMAIL?.trim() || "",
    jiraApiToken:
      workspace.jiraApiToken.trim() || process.env.JIRA_API_TOKEN?.trim() || "",
    jiraJql:
      workspace.jiraJql.trim() ||
      process.env.JIRA_JQL?.trim() ||
      "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC",
    notifier,
    slackWebhookUrl: workspace.slackWebhookUrl.trim() || envSlack,
    notifyWebhookUrl: workspace.notifyWebhookUrl.trim() || envNotify,
    cursorApiKey: workspace.cursorApiKey.trim() || envCursor,
    jevApiKey: workspace.jevApiKey.trim() || envJev,
    jevMode:
      workspace.jevMode === "rules" || process.env.JEV_MODE === "rules"
        ? "rules"
        : workspace.jevMode || "auto",
    githubWebhookSecret: workspace.githubWebhookSecret.trim() || envSecret,
  };
}
