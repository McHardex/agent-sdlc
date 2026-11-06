/**
 * Operator JSON API + HTML UI for workspaces and start/pause/stop.
 * Default bind is loopback (see HOST in index.ts). That is not enough alone when
 * the port is exposed via Cloudflare Tunnel or another reverse proxy — set
 * OPERATOR_API_TOKEN and send Authorization: Bearer or X-Operator-Token.
 */
import type { Express, Request, Response } from "express";
import { requireOperatorAuthUnlessHealth } from "./operatorAuth.ts";
import {
  activateWorkspace,
  createWorkspace,
  ensureDefaultWorkspace,
  getActive,
  getActiveWorkspace,
  getEffectiveSettings,
  listWorkspaces,
  publicWorkspace,
  setRunState,
  updateWorkspace,
  type CiMode,
  type NotifierKind,
  type RunState,
  type TrackerKind,
  type WorkspaceConfig,
} from "./workspace.ts";
import type { NotifierSettings } from "./notifierSettings.ts";
import { canUseTypeSafeJudge } from "./typeSafeJudge.ts";
import { describePlugs, loadPlugs } from "./plugs.ts";
import { compactJobRecords, memory } from "./memory.ts";
import { resolveCloudAgentUrl } from "./cloudAgentUrl.ts";
import { listStackedPrManifests, stackedPrPositionLabel } from "./stackedPrs.ts";
import { completeTaskSummary } from "./humanBrief.ts";
import type { JobRecord } from "./ports.ts";
import {
  isGitHubPrUrl,
  postPrAutomatedCapSummary,
} from "./postPrAutomatedCap.ts";
import { log } from "./log.ts";
import { OPERATOR_HTML } from "./operatorUi.ts";

function sendError(res: Response, status: number, error: string) {
  res.status(status).json({ ok: false, error });
}

/** ≤2 short lines for the jobs panel — prefer stored blurb, never dump the ticket. */
function compactJobBlurb(job: JobRecord): string | null {
  const fromBlurb = job.blurb?.trim();
  if (fromBlurb) {
    return completeTaskSummary(fromBlurb, { maxChars: 160, maxSentences: 2 });
  }
  const fromSummary = job.summary?.trim();
  if (fromSummary && fromSummary.length > 12) {
    return completeTaskSummary(fromSummary, { maxChars: 160, maxSentences: 2 });
  }
  const detail = job.detail?.trim() ?? "";
  if (!detail || /^https:\/\/github\.com\//i.test(detail)) return null;
  return completeTaskSummary(detail, { maxChars: 160, maxSentences: 2 });
}

async function statusPayload() {
  await ensureDefaultWorkspace();
  const active = await getActive();
  const workspace = await getActiveWorkspace();
  const plugs = await describePlugs();
  const settings = await getEffectiveSettings();
  const allJobs = await memory.listJobs();
  const jobs = compactJobRecords(allJobs).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
  const stacks = await listStackedPrManifests();
  const stackByTicket = new Map(stacks.map((s) => [s.ticketId, s]));

  const latestJobs = jobs.slice(0, 40);
  const recentJobs = latestJobs.map((job) => {
    const prUrl = isGitHubPrUrl(job.detail) ? job.detail : null;
    const postPrAutomatedCap = prUrl
      ? postPrAutomatedCapSummary(allJobs, prUrl)
      : null;
    const agentUrl = resolveCloudAgentUrl(job) ?? null;
    const stack = job.ticketId ? stackByTicket.get(job.ticketId) : undefined;
    const layerIndex = job.stackedPrLayer;
    const stackLabel =
      stack && layerIndex != null
        ? stackedPrPositionLabel(stack, layerIndex)
        : stack
          ? `${stack.ticketId} · stacked PRs ${stack.layers.length} layers`
          : null;
    const blurb = compactJobBlurb(job);
    // Memory only — live GitHub title fetches wedged /api/operator/status.
    const title = job.summary?.trim()
      ? job.summary.trim().slice(0, 120)
      : null;
    return {
      ticketId: job.ticketId ?? null,
      status: job.status,
      detail: (job.detail ?? "").slice(0, 160),
      summary: job.summary?.trim() || null,
      blurb,
      title,
      priority: job.priority ?? null,
      createdAt: job.createdAt,
      prUrl,
      postPrAutomatedCap,
      agentId: job.agentId ?? null,
      agentUrl,
      stackLabel,
      stackedPrLayer: layerIndex ?? null,
      stackedPrLayers: stack?.layers.length ?? null,
    };
  });
  return {
    ok: true,
    active,
    workspace: publicWorkspace(workspace),
    plugs,
    hasWebhookSecret: Boolean(settings.ticketIntakeWebhookSecret),
    jobCount: jobs.length,
    maxCloudAgentSeats: settings.maxCloudAgentSeats,
    recentJobs,
    stacks: stacks.map((s) => ({
      ticketId: s.ticketId,
      githubStackedPrNumber: s.githubStackedPrNumber ?? null,
      layerCount: s.layers.length,
      layers: [...s.layers]
        .sort((a, b) => a.index - b.index)
        .map((l) => ({
          index: l.index,
          title: l.title,
          status: l.status,
          branch: l.branch ?? null,
          prUrl: l.prUrl ?? null,
          agentUrl: resolveCloudAgentUrl(l) ?? null,
        })),
    })),
  };
}

export function mountOperatorRoutes(app: Express) {
  app.use("/api/operator", requireOperatorAuthUnlessHealth);

  app.get("/api/operator/status", async (_req, res) => {
    try {
      res.json(await statusPayload());
    } catch (error) {
      log.error("operator", "status failed", {
        error: error instanceof Error ? error.message : String(error),
      });
      sendError(res, 500, "status failed");
    }
  });

  app.post("/api/operator/run", async (req, res) => {
    try {
      const action = String(req.body?.action ?? "") as
        | "start"
        | "pause"
        | "stop";
      const map: Record<string, RunState> = {
        start: "running",
        pause: "paused",
        stop: "stopped",
      };
      const runState = map[action];
      if (!runState) {
        sendError(res, 400, 'action must be "start" | "pause" | "stop"');
        return;
      }
      if (runState === "running") {
        const settings = await getEffectiveSettings();
        if (!settings.codingRepoUrl.trim()) {
          sendError(
            res,
            400,
            "Set codingRepoUrl on the workspace before starting",
          );
          return;
        }
        if (!canUseTypeSafeJudge(settings.judgeApiKey)) {
          sendError(
            res,
            400,
            "JUDGE_API_KEY required (env or workspace) — TypeSafe Judge has no fallback",
          );
          return;
        }
      }
      const active = await setRunState(runState);
      const ws = await getActiveWorkspace();
      log.info("operator", `Run state → ${runState}`, {
        workspace: ws.name,
        workspaceId: active.workspaceId,
      });
      res.json(await statusPayload());
    } catch (error) {
      sendError(
        res,
        500,
        error instanceof Error ? error.message : "run failed",
      );
    }
  });

  app.get("/api/operator/workspaces", async (_req, res) => {
    try {
      await ensureDefaultWorkspace();
      const active = await getActive();
      const workspaces = (await listWorkspaces()).map(publicWorkspace);
      res.json({ ok: true, active, workspaces });
    } catch (error) {
      sendError(
        res,
        500,
        error instanceof Error ? error.message : "list failed",
      );
    }
  });

  app.post("/api/operator/workspaces", async (req, res) => {
    try {
      const name = String(req.body?.name ?? "").trim();
      if (!name) {
        sendError(res, 400, "name is required");
        return;
      }
      const codingRepoUrl = String(req.body?.codingRepoUrl ?? "").trim();
      const ws = await createWorkspace({ name, codingRepoUrl });
      log.info("operator", "Created workspace", { id: ws.id, name: ws.name });
      res.status(201).json({ ok: true, workspace: publicWorkspace(ws) });
    } catch (error) {
      sendError(
        res,
        500,
        error instanceof Error ? error.message : "create failed",
      );
    }
  });

  app.put("/api/operator/workspaces/:id", async (req, res) => {
    try {
      const id = String(req.params.id);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const patch: Partial<WorkspaceConfig> = {};

      const str = (key: keyof WorkspaceConfig) => {
        if (body[key] === undefined) return;
        (patch as Record<string, unknown>)[key] = String(body[key] ?? "");
      };

      str("name");
      str("codingRepoUrl");

      // Secrets: only overwrite when a non-empty value is sent (UI leaves blank = keep).
      if (typeof body.cloudAgentCoderApiKey === "string" && body.cloudAgentCoderApiKey.trim()) {
        patch.cloudAgentCoderApiKey = body.cloudAgentCoderApiKey.trim();
      }
      if (typeof body.judgeApiKey === "string" && body.judgeApiKey.trim()) {
        patch.judgeApiKey = body.judgeApiKey.trim();
      }
      if (
        typeof body.ticketIntakeWebhookSecret === "string" &&
        body.ticketIntakeWebhookSecret.trim()
      ) {
        patch.ticketIntakeWebhookSecret = body.ticketIntakeWebhookSecret.trim();
      }

      if (body.clearCloudAgentCoderApiKey === true) patch.cloudAgentCoderApiKey = "";
      if (body.clearJudgeApiKey === true) patch.judgeApiKey = "";
      if (body.clearTicketIntakeWebhookSecret === true) patch.ticketIntakeWebhookSecret = "";

      const notifierPatch: Partial<NotifierSettings> = {};
      if (body.notifier !== undefined) {
        const n = String(body.notifier) as NotifierKind;
        if (!["console", "telegram", "slack", "webhook"].includes(n)) {
          sendError(res, 400, "invalid notifier");
          return;
        }
        notifierPatch.kind = n;
      }
      if (typeof body.notifierBotToken === "string" && body.notifierBotToken.trim()) {
        notifierPatch.botToken = body.notifierBotToken.trim();
      }
      if (typeof body.notifierChatId === "string") {
        notifierPatch.chatId = body.notifierChatId.trim();
      }
      if (
        typeof body.notifierWebhookUrl === "string" &&
        body.notifierWebhookUrl.trim()
      ) {
        notifierPatch.webhookUrl = body.notifierWebhookUrl.trim();
      }
      if (body.clearNotifierBotToken === true) notifierPatch.botToken = "";
      if (body.clearNotifierChatId === true) notifierPatch.chatId = "";
      if (body.clearNotifierWebhookUrl === true) notifierPatch.webhookUrl = "";
      if (Object.keys(notifierPatch).length > 0) {
        patch.notifierSettings = notifierPatch as WorkspaceConfig["notifierSettings"];
      }

      const trackerPatch: Partial<import("./trackerSettings.ts").TrackerSettings> = {};
      if (body.tracker !== undefined) {
        const t = String(body.tracker) as TrackerKind;
        if (!["github", "jira", "none"].includes(t)) {
          sendError(res, 400, "invalid tracker");
          return;
        }
        trackerPatch.kind = t;
      }
      if (typeof body.trackerLabel === "string") trackerPatch.label = body.trackerLabel.trim() || "agent";
      if (typeof body.trackerBaseUrl === "string") trackerPatch.baseUrl = body.trackerBaseUrl.trim();
      if (typeof body.trackerEmail === "string") trackerPatch.email = body.trackerEmail.trim();
      if (typeof body.trackerQuery === "string") trackerPatch.query = body.trackerQuery.trim();
      if (typeof body.trackerApiToken === "string" && body.trackerApiToken.trim()) {
        trackerPatch.apiToken = body.trackerApiToken.trim();
      }
      if (body.clearTrackerApiToken === true) trackerPatch.apiToken = "";
      if (Object.keys(trackerPatch).length > 0) {
        patch.trackerSettings = trackerPatch as WorkspaceConfig["trackerSettings"];
      }
      if (body.ciMode !== undefined) {
        const c = String(body.ciMode) as CiMode;
        if (!["github", "permissive"].includes(c)) {
          sendError(res, 400, "invalid ciMode");
          return;
        }
        patch.ciMode = c;
      }
      if (body.maxCloudAgentSeats !== undefined) {
        patch.maxCloudAgentSeats = Number(body.maxCloudAgentSeats);
      }
      const ws = await updateWorkspace(id, patch);
      log.info("operator", "Updated workspace", { name: ws.name, id: ws.id });
      res.json({ ok: true, workspace: publicWorkspace(ws) });
    } catch (error) {
      const message = error instanceof Error ? error.message : "update failed";
      sendError(res, /not found/.test(message) ? 404 : 500, message);
    }
  });

  app.post("/api/operator/test-notify", async (_req, res) => {
    try {
      const summary = await describePlugs();
      const { notifier } = await loadPlugs();
      await notifier.notify({
        title: "agent-sdlc test ping",
        body: `Notifier check (${summary.alerts}). If you got this, the active notifier is wired.`,
      });
      res.json({ ok: true, alerts: summary.alerts });
    } catch (error) {
      const message = error instanceof Error ? error.message : "notify failed";
      sendError(res, 500, message);
    }
  });

  app.post("/api/operator/workspaces/:id/activate", async (req, res) => {
    try {
      const active = await activateWorkspace(String(req.params.id));
      const ws = await getActiveWorkspace();
      log.info("operator", "Activated workspace (stopped)", {
        workspace: ws.name,
        workspaceId: active.workspaceId,
      });
      res.json(await statusPayload());
    } catch (error) {
      const message = error instanceof Error ? error.message : "activate failed";
      sendError(res, /not found/.test(message) ? 404 : 500, message);
    }
  });

  app.get("/", requireOperatorAuthUnlessHealth, (_req: Request, res: Response) => {
    res.type("html").send(OPERATOR_HTML);
  });
}
