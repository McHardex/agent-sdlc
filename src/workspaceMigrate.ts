/**
 * Workspace on-disk migrations: legacy flat `.data/*.json`, config key renames.
 */
import { mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import {
  migrateLegacyFileOnce,
  readJsonFileOrNull,
  writeJsonAtomic,
} from "./jsonFile.ts";
import { log } from "./log.ts";
import {
  emptyNotifierSettings,
  parseNotifierKind,
  type NotifierSettings,
} from "./notifierSettings.ts";
import {
  emptyTrackerSettings,
  parseTrackerKind,
  type TrackerSettings,
} from "./trackerSettings.ts";
import {
  dataRoot,
  workspaceBudgetPath,
  workspaceConfigPath,
  workspaceJobsPath,
  workspaceReviewSeenPath,
  workspacesDir,
} from "./workspacePaths.ts";
import {
  clampMaxCloudAgentSeats,
  type WorkspaceConfig,
} from "./workspaceTypes.ts";
import {
  normalizeGithubTrackerRepos,
  parseOwnerRepo,
} from "./githubTracker.ts";

function nowIso() {
  return new Date().toISOString();
}

async function ensureWorkspacesDir() {
  await mkdir(workspacesDir(), { recursive: true });
}

/** Migrate legacy flat `.data/*.json` into the default workspace once. */
export async function migrateLegacyIfNeeded(defaultId: string) {
  const pairs: Array<[string, string]> = [
    [path.join(dataRoot(), "jobs.json"), workspaceJobsPath(defaultId)],
    [
      path.join(dataRoot(), "review-seen.json"),
      workspaceReviewSeenPath(defaultId),
    ],
    [path.join(dataRoot(), "budget.json"), workspaceBudgetPath(defaultId)],
  ];
  for (const [legacy, target] of pairs) {
    await migrateLegacyFileOnce(legacy, target);
  }
}

/** Raw on-disk shape may still carry pre-rename / flat keys. */
export type WorkspaceConfigRaw = Partial<WorkspaceConfig> & {
  id?: string;
  githubTrackerRepos?: unknown;
  /** Legacy name before GITHUB_WEBHOOK_SECRET / githubWebhookSecret. */
  ticketIntakeWebhookSecret?: string;
  cursorApiKey?: string;
  jevApiKey?: string;
  maxConcurrentCoders?: unknown;
  slackWebhookUrl?: string;
  notifyWebhookUrl?: string;
  tracker?: string;
  trackerLabel?: string;
  trackerEmail?: string;
  trackerBaseUrl?: string;
  trackerQuery?: string;
  trackerApiToken?: string;
  jiraBaseUrl?: string;
  jiraEmail?: string;
  jiraApiToken?: string;
  jiraJql?: string;
  notifier?: string;
  jevMode?: string;
  trackerSettings?: Partial<TrackerSettings> & { repo?: string };
};

/**
 * Canonical disk field: githubWebhookSecret.
 * Also accepts legacy ticketIntakeWebhookSecret; never bake env into config.json.
 * Effective settings fall back to GITHUB_WEBHOOK_SECRET.
 */
export function migrateGithubWebhookSecret(raw: WorkspaceConfigRaw): {
  diskSecret: string;
  shouldPersist: boolean;
} {
  const fromCanonical =
    typeof raw.githubWebhookSecret === "string"
      ? raw.githubWebhookSecret.trim()
      : "";
  const fromLegacy =
    typeof raw.ticketIntakeWebhookSecret === "string"
      ? raw.ticketIntakeWebhookSecret.trim()
      : "";
  const hadLegacyKey = Object.prototype.hasOwnProperty.call(
    raw,
    "ticketIntakeWebhookSecret",
  );
  const missingCanonical = typeof raw.githubWebhookSecret !== "string";
  const diskSecret = fromCanonical || fromLegacy;
  const shouldPersist = hadLegacyKey || (missingCanonical && fromLegacy !== "");
  return { diskSecret, shouldPersist };
}

/** @deprecated Use migrateGithubWebhookSecret */
export function migrateTicketIntakeWebhookSecret(raw: WorkspaceConfigRaw) {
  return migrateGithubWebhookSecret(raw);
}

function coalesceTrackerSettings(raw: WorkspaceConfigRaw): TrackerSettings {
  const nested = emptyTrackerSettings(raw.trackerSettings);
  const flatKind = parseTrackerKind(raw.tracker);
  const kind =
    raw.tracker != null && String(raw.tracker).trim()
      ? (flatKind ?? nested.kind)
      : nested.kind;
  return emptyTrackerSettings({
    kind,
    label:
      (typeof raw.trackerLabel === "string" ? raw.trackerLabel.trim() : "") ||
      nested.label,
    apiToken:
      nested.apiToken ||
      (typeof raw.trackerApiToken === "string"
        ? raw.trackerApiToken.trim()
        : "") ||
      (typeof raw.jiraApiToken === "string" ? raw.jiraApiToken.trim() : ""),
    email:
      nested.email ||
      (typeof raw.trackerEmail === "string" ? raw.trackerEmail.trim() : "") ||
      (typeof raw.jiraEmail === "string" ? raw.jiraEmail.trim() : ""),
    baseUrl:
      nested.baseUrl ||
      (typeof raw.trackerBaseUrl === "string"
        ? raw.trackerBaseUrl.trim()
        : "") ||
      (typeof raw.jiraBaseUrl === "string" ? raw.jiraBaseUrl.trim() : ""),
    query:
      nested.query ||
      (typeof raw.trackerQuery === "string" ? raw.trackerQuery.trim() : "") ||
      (typeof raw.jiraJql === "string" ? raw.jiraJql.trim() : ""),
    defaultRepoUrl: nested.defaultRepoUrl,
  });
}

function coalesceNotifierSettings(raw: WorkspaceConfigRaw): NotifierSettings {
  const nested = emptyNotifierSettings(raw.notifierSettings);
  const flatKind = parseNotifierKind(raw.notifier);
  let kind = nested.kind;
  if (raw.notifier != null && String(raw.notifier).trim() && flatKind) {
    kind = flatKind;
  }

  let webhookUrl = nested.webhookUrl;
  const slackLegacy =
    typeof raw.slackWebhookUrl === "string" ? raw.slackWebhookUrl.trim() : "";
  const notifyLegacy =
    typeof raw.notifyWebhookUrl === "string" ? raw.notifyWebhookUrl.trim() : "";

  if (!webhookUrl && slackLegacy) {
    webhookUrl = slackLegacy;
    if (kind === "console") kind = "slack";
  } else if (!webhookUrl && notifyLegacy) {
    webhookUrl = notifyLegacy;
    if (kind === "console") kind = "webhook";
  } else if (slackLegacy && notifyLegacy && slackLegacy !== notifyLegacy) {
    log.warn("workspace", "Both slackWebhookUrl and notifyWebhookUrl set — using slack URL", {
      workspaceId: raw.id ?? null,
    });
    webhookUrl = webhookUrl || slackLegacy;
    if (kind === "console") kind = "slack";
  }

  return emptyNotifierSettings({
    kind,
    botToken: nested.botToken,
    chatId: nested.chatId,
    webhookUrl,
  });
}

function coerceGithubTrackerRepos(
  cfg: WorkspaceConfigRaw,
): string[] {
  if (Array.isArray(cfg.githubTrackerRepos)) {
    return normalizeGithubTrackerRepos(
      cfg.githubTrackerRepos.map(String),
    );
  }
  // Seed from legacy single codingRepoUrl so existing profiles keep intake.
  const coding = (cfg.codingRepoUrl ?? "").trim();
  if (!coding) return [];
  try {
    const { owner, repo } = parseOwnerRepo(coding);
    return normalizeGithubTrackerRepos([`${owner}/${repo}`]);
  } catch {
    return [];
  }
}

/** In-memory normalize only — does not write config.json. */
export function normalizeWorkspaceFromRaw(
  cfg: WorkspaceConfigRaw,
): WorkspaceConfig {
  if (cfg.id == null || cfg.id === "") {
    throw new Error("workspace config missing id");
  }
  const { diskSecret } = migrateGithubWebhookSecret(cfg);
  const seatsRaw =
    cfg.maxCloudAgentSeats ??
    (cfg as WorkspaceConfigRaw).maxConcurrentCoders;
  return {
    id: cfg.id,
    name: cfg.name ?? "workspace",
    codingRepoUrl: cfg.codingRepoUrl ?? "",
    githubTrackerRepos: coerceGithubTrackerRepos(cfg),
    trackerSettings: coalesceTrackerSettings(cfg),
    notifierSettings: coalesceNotifierSettings(cfg),
    ciMode:
      cfg.ciMode === "permissive" || cfg.ciMode === "github"
        ? cfg.ciMode
        : "github",
    cloudAgentCoderApiKey:
      cfg.cloudAgentCoderApiKey?.trim() ||
      (typeof cfg.cursorApiKey === "string" ? cfg.cursorApiKey.trim() : "") ||
      "",
    judgeApiKey:
      cfg.judgeApiKey?.trim() ||
      (typeof cfg.jevApiKey === "string" ? cfg.jevApiKey.trim() : "") ||
      "",
    githubWebhookSecret: diskSecret,
    coderModelCheap: cfg.coderModelCheap ?? "",
    coderModelStandard: cfg.coderModelStandard ?? "",
    coderModelStrong: cfg.coderModelStrong ?? "",
    coderModelDefaultBand: cfg.coderModelDefaultBand ?? "standard",
    maxCloudAgentSeats: clampMaxCloudAgentSeats(seatsRaw),
    createdAt: cfg.createdAt ?? nowIso(),
    updatedAt: cfg.updatedAt ?? nowIso(),
  };
}

const LEGACY_WORKSPACE_KEYS = [
  "ticketIntakeWebhookSecret",
  "cursorApiKey",
  "jevApiKey",
  "maxConcurrentCoders",
  "slackWebhookUrl",
  "notifyWebhookUrl",
  "tracker",
  "trackerLabel",
  "trackerEmail",
  "trackerBaseUrl",
  "trackerQuery",
  "trackerApiToken",
  "jiraBaseUrl",
  "jiraEmail",
  "jiraApiToken",
  "jiraJql",
  "notifier",
  "jevMode",
] as const;

function rawHasLegacyKeys(raw: WorkspaceConfigRaw): boolean {
  if (
    LEGACY_WORKSPACE_KEYS.some((k) =>
      Object.prototype.hasOwnProperty.call(raw, k),
    )
  ) {
    return true;
  }
  const ts = raw.trackerSettings;
  if (ts && Object.prototype.hasOwnProperty.call(ts, "repo")) {
    return true;
  }
  return false;
}

export function workspaceNeedsDiskMigration(raw: WorkspaceConfigRaw): boolean {
  if (!raw?.id) return false;
  if (rawHasLegacyKeys(raw)) return true;
  return migrateTicketIntakeWebhookSecret(raw).shouldPersist;
}

/** Write normalized config when legacy / flat keys are present on disk. */
export async function migrateWorkspaceOnDisk(id: string): Promise<boolean> {
  const raw = await readJsonFileOrNull<WorkspaceConfigRaw>(
    workspaceConfigPath(id),
  );
  if (!raw?.id) return false;
  if (!workspaceNeedsDiskMigration(raw)) return false;
  const normalized = normalizeWorkspaceFromRaw(raw);
  await writeJsonAtomic(workspaceConfigPath(id), {
    ...normalized,
    updatedAt: nowIso(),
  });
  log.info("workspace", "Migrated workspace config on disk", { id });
  return true;
}

/** Run once at boot — never during getWorkspace reads. */
export async function migrateAllWorkspaceConfigs(): Promise<number> {
  await ensureWorkspacesDir();
  let names: string[] = [];
  try {
    names = await readdir(workspacesDir());
  } catch {
    return 0;
  }
  let count = 0;
  for (const name of names) {
    if (await migrateWorkspaceOnDisk(name)) count += 1;
  }
  return count;
}
