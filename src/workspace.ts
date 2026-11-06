/**
 * Named workspaces: one active at a time, plugs + memory per workspace.
 * Env = deploy defaults; workspace config overrides for the active profile.
 */
import { mkdir, readdir } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import {
  emptyNotifierSettings,
  mergeNotifierSettings,
  notifierSettingsFromEnv,
} from "./notifierSettings.ts";
import { canUseGithubTracker } from "./githubTracker.ts";
import { log } from "./log.ts";
import { readJsonFileOrNull, writeJsonAtomic } from "./jsonFile.ts";
import {
  emptyTrackerSettings,
  mergeTrackerSettings,
  trackerSettingsFromEnv,
} from "./trackerSettings.ts";
import {
  migrateAllWorkspaceConfigs,
  migrateLegacyIfNeeded,
  normalizeWorkspaceFromRaw,
  type WorkspaceConfigRaw,
} from "./workspaceMigrate.ts";
import {
  activePath,
  dataRoot,
  workspaceBudgetPath,
  workspaceConfigPath,
  workspaceDir,
  workspaceJobsPath,
  workspaceReviewSeenPath,
  workspacesDir,
} from "./workspacePaths.ts";
import {
  clampMaxCloudAgentSeats,
  MAX_CLOUD_AGENT_SEATS_DEFAULT,
  type ActiveState,
  type CiMode,
  type NotifierKind,
  type NotifierSettings,
  type RunState,
  type TrackerKind,
  type TrackerSettings,
  type WorkspaceConfig,
} from "./workspaceTypes.ts";

export type { RunState, CiMode, WorkspaceConfig, ActiveState };
export type { TrackerKind, TrackerSettings, NotifierKind, NotifierSettings };
export {
  MAX_CLOUD_AGENT_SEATS_MIN,
  MAX_CLOUD_AGENT_SEATS_MAX,
  MAX_CLOUD_AGENT_SEATS_DEFAULT,
  clampMaxCloudAgentSeats,
} from "./workspaceTypes.ts";
export {
  dataRoot,
  workspaceDir,
  workspaceConfigPath,
  workspaceJobsPath,
  workspaceReviewSeenPath,
  workspaceBudgetPath,
} from "./workspacePaths.ts";
export {
  migrateLegacyIfNeeded,
  migrateTicketIntakeWebhookSecret,
  normalizeWorkspaceFromRaw,
  workspaceNeedsDiskMigration,
  migrateWorkspaceOnDisk,
  migrateAllWorkspaceConfigs,
  type WorkspaceConfigRaw,
} from "./workspaceMigrate.ts";

function nowIso() {
  return new Date().toISOString();
}

function newId() {
  return randomBytes(4).toString("hex");
}

async function ensureDirs() {
  await mkdir(workspacesDir(), { recursive: true });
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
    trackerSettings: emptyTrackerSettings(partial.trackerSettings),
    notifierSettings: emptyNotifierSettings(partial.notifierSettings),
    ciMode:
      partial.ciMode ??
      (process.env.CI_MODE === "permissive" ? "permissive" : "github"),
    cloudAgentCoderApiKey: partial.cloudAgentCoderApiKey ?? "",
    judgeApiKey: partial.judgeApiKey ?? "",
    ticketIntakeWebhookSecret: partial.ticketIntakeWebhookSecret ?? "",
    coderModelCheap: partial.coderModelCheap ?? "",
    coderModelStandard:
      partial.coderModelStandard ??
      (process.env.CLOUD_AGENT_CODER_MODEL_ID?.trim() || ""),
    coderModelStrong: partial.coderModelStrong ?? "",
    coderModelDefaultBand: partial.coderModelDefaultBand ?? "standard",
    maxCloudAgentSeats: clampMaxCloudAgentSeats(
      partial.maxCloudAgentSeats ??
        process.env.MAX_CLOUD_AGENT_SEATS ??
        MAX_CLOUD_AGENT_SEATS_DEFAULT,
    ),
    createdAt: partial.createdAt ?? ts,
    updatedAt: ts,
  };
}

async function readActiveRaw(): Promise<ActiveState | null> {
  return readJsonFileOrNull<ActiveState>(activePath());
}

export async function ensureDefaultWorkspace(): Promise<WorkspaceConfig> {
  await ensureDirs();
  const existing = await listWorkspaces();
  if (existing.length > 0) {
    await migrateAllWorkspaceConfigs();
    const active = await readActiveRaw();
    const match = existing.find((w) => w.id === active?.workspaceId);
    if (match) {
      if (!active) {
        await writeJsonAtomic(activePath(), {
          workspaceId: match.id,
          runState: "stopped" as RunState,
        });
      }
      return match;
    }
    const first = existing[0]!;
    log.warn("workspace", "Active workspace id missing or unknown — switching", {
      requestedId: active?.workspaceId ?? null,
      resolvedId: first.id,
    });
    await writeJsonAtomic(activePath(), {
      workspaceId: first.id,
      runState: (active?.runState ?? "stopped") as RunState,
    });
    return first;
  }

  const fromEnv = trackerSettingsFromEnv();
  const trackerSettings =
    fromEnv.kind === "github" &&
    !canUseGithubTracker() &&
    !process.env.TRACKER?.trim()
      ? emptyTrackerSettings({ ...fromEnv, kind: "none" })
      : fromEnv;
  const created = emptyConfig({
    name: "Main",
    codingRepoUrl: fromEnv.defaultRepoUrl || "",
    trackerSettings,
    notifierSettings: notifierSettingsFromEnv(),
  });
  await writeJsonAtomic(workspaceConfigPath(created.id), created);
  await writeJsonAtomic(workspaceJobsPath(created.id), []);
  await writeJsonAtomic(workspaceReviewSeenPath(created.id), { ids: [] });
  await migrateLegacyIfNeeded(created.id);
  await writeJsonAtomic(activePath(), {
    workspaceId: created.id,
    runState: "stopped" as RunState,
  });
  return created;
}

export async function listWorkspaces(): Promise<WorkspaceConfig[]> {
  await ensureDirs();
  let names: string[] = [];
  try {
    names = await readdir(workspacesDir());
  } catch {
    return [];
  }
  const out: WorkspaceConfig[] = [];
  for (const name of names) {
    const raw = await readJsonFileOrNull<WorkspaceConfigRaw>(
      workspaceConfigPath(name),
    );
    if (raw?.id) out.push(normalizeWorkspaceFromRaw(raw));
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export async function getWorkspace(id: string): Promise<WorkspaceConfig | null> {
  const raw = await readJsonFileOrNull<WorkspaceConfigRaw>(
    workspaceConfigPath(id),
  );
  if (!raw?.id) return null;
  return normalizeWorkspaceFromRaw(raw);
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
  await writeJsonAtomic(workspaceConfigPath(cfg.id), cfg);
  await writeJsonAtomic(workspaceJobsPath(cfg.id), []);
  await writeJsonAtomic(workspaceReviewSeenPath(cfg.id), { ids: [] });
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
    trackerSettings: emptyTrackerSettings({
      ...emptyTrackerSettings(current.trackerSettings),
      ...patch.trackerSettings,
    }),
    notifierSettings: emptyNotifierSettings({
      ...emptyNotifierSettings(current.notifierSettings),
      ...patch.notifierSettings,
    }),
  };
  if (patch.maxCloudAgentSeats !== undefined) {
    next.maxCloudAgentSeats = clampMaxCloudAgentSeats(
      patch.maxCloudAgentSeats,
    );
  } else {
    next.maxCloudAgentSeats = clampMaxCloudAgentSeats(
      current.maxCloudAgentSeats,
    );
  }
  await writeJsonAtomic(workspaceConfigPath(id), next);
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
  await writeJsonAtomic(activePath(), fallback);
  return fallback;
}

export async function setActive(next: ActiveState): Promise<ActiveState> {
  const ws = await getWorkspace(next.workspaceId);
  if (!ws) throw new Error(`workspace not found: ${next.workspaceId}`);
  await writeJsonAtomic(activePath(), next);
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
  const ts = emptyTrackerSettings(ws.trackerSettings);
  return {
    id: ws.id,
    name: ws.name,
    codingRepoUrl: ws.codingRepoUrl,
    tracker: ts.kind,
    trackerLabel: ts.label,
    trackerBaseUrl: ts.baseUrl,
    trackerEmail: ts.email,
    trackerQuery: ts.query,
    hasTrackerApiToken: Boolean(ts.apiToken.trim()),
    notifier: ws.notifierSettings?.kind ?? "console",
    hasNotifierBotToken: Boolean(ws.notifierSettings?.botToken?.trim()),
    hasNotifierChatId: Boolean(ws.notifierSettings?.chatId?.trim()),
    hasNotifierWebhookUrl: Boolean(ws.notifierSettings?.webhookUrl?.trim()),
    notifierChatIdPublic: ws.notifierSettings?.chatId?.trim() || "",
    ciMode: ws.ciMode ?? "github",
    hasCloudAgentCoderApiKey: Boolean(ws.cloudAgentCoderApiKey?.trim()),
    hasJudgeApiKey: Boolean(ws.judgeApiKey?.trim()),
    hasTicketIntakeWebhookSecret: Boolean(
      ws.ticketIntakeWebhookSecret?.trim(),
    ),
    coderModelCheap: ws.coderModelCheap?.trim() || "",
    coderModelStandard: ws.coderModelStandard?.trim() || "",
    coderModelStrong: ws.coderModelStrong?.trim() || "",
    coderModelDefaultBand: ws.coderModelDefaultBand?.trim() || "standard",
    maxCloudAgentSeats: clampMaxCloudAgentSeats(ws.maxCloudAgentSeats),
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
  trackerSettings: TrackerSettings;
  tracker: TrackerKind;
  trackerLabel: string;
  jiraBaseUrl: string;
  jiraEmail: string;
  jiraApiToken: string;
  jiraJql: string;
  notifierSettings: NotifierSettings;
  notifier: NotifierKind;
  ciMode: CiMode;
  cloudAgentCoderApiKey: string;
  judgeApiKey: string;
  ticketIntakeWebhookSecret: string;
  coderModelCheap: string;
  coderModelStandard: string;
  coderModelStrong: string;
  coderModelDefaultBand: "cheap" | "standard" | "strong";
  maxCloudAgentSeats: number;
}> {
  const active = await getActive();
  const workspace = (await getWorkspace(active.workspaceId))!;
  const envCoder = process.env.CLOUD_AGENT_CODER_API_KEY?.trim() || "";
  const envJudge = process.env.JUDGE_API_KEY?.trim() || "";
  const envSecret = process.env.TICKET_INTAKE_WEBHOOK_SECRET?.trim() || "";
  const envModel = process.env.CLOUD_AGENT_CODER_MODEL_ID?.trim() || "";
  const envCiPermissive = process.env.CI_MODE === "permissive";

  const trackerSettings = mergeTrackerSettings(
    emptyTrackerSettings(workspace.trackerSettings),
    trackerSettingsFromEnv(),
  );

  const codingRepoUrl =
    workspace.codingRepoUrl.trim() || trackerSettings.defaultRepoUrl || "";

  const notifierSettings = mergeNotifierSettings(
    emptyNotifierSettings(workspace.notifierSettings),
    notifierSettingsFromEnv(),
  );

  return {
    workspace,
    runState: active.runState,
    codingRepoUrl,
    trackerSettings,
    tracker: trackerSettings.kind,
    trackerLabel: trackerSettings.label || "agent",
    jiraBaseUrl: trackerSettings.baseUrl,
    jiraEmail: trackerSettings.email,
    jiraApiToken: trackerSettings.apiToken,
    jiraJql:
      trackerSettings.query ||
      "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC",
    notifierSettings,
    notifier: notifierSettings.kind,
    ciMode:
      workspace.ciMode === "permissive" || workspace.ciMode === "github"
        ? workspace.ciMode
        : envCiPermissive
          ? "permissive"
          : "github",
    cloudAgentCoderApiKey: workspace.cloudAgentCoderApiKey?.trim() || envCoder,
    judgeApiKey: workspace.judgeApiKey?.trim() || envJudge,
    ticketIntakeWebhookSecret: (() => {
      const raw = workspace.ticketIntakeWebhookSecret;
      if (raw != null && typeof raw !== "string") {
        throw new Error(
          `workspace ${workspace.id}: ticketIntakeWebhookSecret must be a string (got ${typeof raw})`,
        );
      }
      return (typeof raw === "string" ? raw.trim() : "") || envSecret;
    })(),
    coderModelCheap: workspace.coderModelCheap?.trim() || "",
    coderModelStandard:
      workspace.coderModelStandard?.trim() || envModel || "",
    coderModelStrong: workspace.coderModelStrong?.trim() || "",
    coderModelDefaultBand: (["cheap", "standard", "strong"] as const).includes(
      workspace.coderModelDefaultBand as "cheap" | "standard" | "strong",
    )
      ? (workspace.coderModelDefaultBand as "cheap" | "standard" | "strong")
      : "standard",
    maxCloudAgentSeats: clampMaxCloudAgentSeats(
      workspace.maxCloudAgentSeats ??
        process.env.MAX_CLOUD_AGENT_SEATS ??
        MAX_CLOUD_AGENT_SEATS_DEFAULT,
    ),
  };
}
