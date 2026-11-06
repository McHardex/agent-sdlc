import type {
  NotifierKind,
  NotifierSettings,
} from "./notifierSettings.ts";
import type {
  TrackerKind,
  TrackerSettings,
} from "./trackerSettings.ts";

export type RunState = "running" | "paused" | "stopped";

/** github = real Checks API; permissive = always pass (local/dev). */
export type CiMode = "github" | "permissive";

export type WorkspaceConfig = {
  id: string;
  name: string;
  codingRepoUrl: string;
  trackerSettings: TrackerSettings;
  notifierSettings: NotifierSettings;
  ciMode: CiMode;
  cloudAgentCoderApiKey: string;
  judgeApiKey: string;
  ticketIntakeWebhookSecret: string;
  coderModelCheap: string;
  coderModelStandard: string;
  coderModelStrong: string;
  coderModelDefaultBand: string;
  maxCloudAgentSeats: number;
  createdAt: string;
  updatedAt: string;
};

export type ActiveState = {
  workspaceId: string;
  runState: RunState;
};

export type { TrackerKind, TrackerSettings, NotifierKind, NotifierSettings };

/** Operator attention ceiling — not a spend brake. */
export const MAX_CLOUD_AGENT_SEATS_MIN = 1;
export const MAX_CLOUD_AGENT_SEATS_MAX = 10;
export const MAX_CLOUD_AGENT_SEATS_DEFAULT = 3;

export function clampMaxCloudAgentSeats(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return MAX_CLOUD_AGENT_SEATS_DEFAULT;
  return Math.min(
    MAX_CLOUD_AGENT_SEATS_MAX,
    Math.max(MAX_CLOUD_AGENT_SEATS_MIN, Math.round(n)),
  );
}
