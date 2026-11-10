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
import {
  canUseGithubTracker,
  listGithubAccessibleRepos,
  normalizeGithubTrackerRepos,
} from "./githubTracker.ts";
import { describePlugs, loadPlugs } from "./plugs.ts";
import { pollAndSendTickets } from "./ticketIntake.ts";
import { compactJobRecords, memory } from "./memory.ts";
import {
  archiveAllRememberedJobs,
  archiveRememberedJob,
  unarchiveRememberedJob,
} from "./jobArchive.ts";
import { resolveCloudAgentUrl } from "./cloudAgentUrl.ts";
import { listStackedPrManifests, stackedPrPositionLabel } from "./stackedPrs.ts";
import {
  completeTaskSummary,
  issueUrlForJob,
  ticketIssueUrl,
} from "./humanBrief.ts";
import type { JobRecord } from "./ports.ts";
import {
  isGitHubPrUrl,
  postPrAutomatedCapSummary,
} from "./postPrAutomatedCap.ts";
import { log } from "./log.ts";
import { runtimeEnv } from "./workspacePaths.ts";
import { buildUsageReport } from "./usageReport.ts";
import { decideProposal } from "./proposalActions.ts";
import { runRadarRead } from "./radarWorker.ts";
import { OPERATOR_HTML } from "./operatorUi.ts";
import { revertSkillText, skillProofView } from "./skillProof.ts";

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
  const jobs = compactJobRecords(allJobs)
    .filter(
      (j) =>
        j.status !== "ignored_duplicate" &&
        !j.eventId.startsWith("post-pr-auto:"),
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const stacks = await listStackedPrManifests();
  const stackByTicket = new Map(stacks.map((s) => [s.ticketId, s]));

  const latestJobs = jobs.slice(0, 120);
  const recentJobs = latestJobs.map((job) => {
    const prUrl =
      isGitHubPrUrl(job.detail) ?
        job.detail
      : job.ticketId ?
        (allJobs
          .filter(
            (j) =>
              j.ticketId === job.ticketId && isGitHubPrUrl(j.detail),
          )
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
          ?.detail ?? null)
      : null;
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
    const ticketUrl =
      (job.ticketId
        ? issueUrlForJob(job) ??
          ticketIssueUrl(
            job.ticketId,
            job.repoUrl || settings.codingRepoUrl,
          )
        : undefined) ?? null;
    const prNumber = prUrl
      ? (prUrl.match(/\/pull\/(\d+)/i)?.[1] ?? null)
      : null;
    return {
      eventId: job.eventId,
      ticketId: job.ticketId ?? null,
      ticketUrl,
      repoUrl: job.repoUrl ?? null,
      status: job.status,
      detail: (job.detail ?? "").slice(0, 160),
      summary: job.summary?.trim() || null,
      blurb,
      title,
      priority: job.priority ?? null,
      createdAt: job.createdAt,
      prUrl,
      prNumber,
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
    runtimeEnv: runtimeEnv(),
    active,
    workspace: publicWorkspace(workspace),
    plugs,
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
        if (settings.tracker === "github" && !canUseGithubTracker()) {
          sendError(
            res,
            400,
            "GITHUB_TOKEN required (or gh auth login) before starting with GitHub Issues",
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

      if (Array.isArray(body.githubTrackerRepos)) {
        patch.githubTrackerRepos = normalizeGithubTrackerRepos(
          body.githubTrackerRepos.map(String),
        );
      }

      // Secrets: only overwrite when a non-empty value is sent (UI leaves blank = keep).
      if (typeof body.cloudAgentCoderApiKey === "string" && body.cloudAgentCoderApiKey.trim()) {
        patch.cloudAgentCoderApiKey = body.cloudAgentCoderApiKey.trim();
      }
      if (typeof body.judgeApiKey === "string" && body.judgeApiKey.trim()) {
        patch.judgeApiKey = body.judgeApiKey.trim();
      }
      if (body.clearCloudAgentCoderApiKey === true) patch.cloudAgentCoderApiKey = "";
      if (body.clearJudgeApiKey === true) patch.judgeApiKey = "";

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

  /** Repos the machine GITHUB_TOKEN can see — for the Operator allowlist picker. */
  app.get("/api/operator/github-repos", async (_req, res) => {
    try {
      if (!canUseGithubTracker()) {
        sendError(
          res,
          400,
          "GITHUB_TOKEN required (or gh auth login) to list repos",
        );
        return;
      }
      const repos = await listGithubAccessibleRepos();
      res.json({ ok: true, repos });
    } catch (error) {
      sendError(
        res,
        500,
        error instanceof Error ? error.message : "list repos failed",
      );
    }
  });

  /** Force Ticket Intake now (same as notifier run_intake). */
  app.post("/api/operator/intake", async (_req, res) => {
    try {
      const { isAcceptingWork } = await import("./workspace.ts");
      if (!(await isAcceptingWork())) {
        sendError(res, 409, "Workspace is not running — Start first");
        return;
      }
      const tickets = await pollAndSendTickets();
      log.info("operator", "Manual ticket intake", {
        newTickets: tickets.count,
        skipped: tickets.skippedCount,
      });
      res.json({ ok: true, tickets, ...(await statusPayload()) });
    } catch (error) {
      sendError(
        res,
        500,
        error instanceof Error ? error.message : "intake failed",
      );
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

  /** Prune one remembered job → status archived + Cloud Agent archive. */
  app.post("/api/operator/jobs/archive", async (req, res) => {
    try {
      const ticketId =
        typeof req.body?.ticketId === "string" ? req.body.ticketId.trim() : "";
      const eventId =
        typeof req.body?.eventId === "string" ? req.body.eventId.trim() : "";
      if (!ticketId && !eventId) {
        sendError(res, 400, "ticketId or eventId required");
        return;
      }
      const result = await archiveRememberedJob({
        memory,
        ticketId: ticketId || undefined,
        eventId: eventId || undefined,
      });
      if (result.error === "job not found") {
        sendError(res, 404, result.error);
        return;
      }
      res.json({ ok: true, ...result, ...(await statusPayload()) });
    } catch (error) {
      sendError(
        res,
        500,
        error instanceof Error ? error.message : "archive failed",
      );
    }
  });

  /** Prune every non-archived remembered job. */
  app.post("/api/operator/jobs/archive-all", async (_req, res) => {
    try {
      const { results, archived } = await archiveAllRememberedJobs({ memory });
      log.info("operator", "Archived all remembered jobs", {
        archived,
        total: results.length,
      });
      res.json({ ok: true, archived, results, ...(await statusPayload()) });
    } catch (error) {
      sendError(
        res,
        500,
        error instanceof Error ? error.message : "archive-all failed",
      );
    }
  });

  /** Restore archived job + Cloud Agent. */
  app.post("/api/operator/jobs/unarchive", async (req, res) => {
    try {
      const ticketId =
        typeof req.body?.ticketId === "string" ? req.body.ticketId.trim() : "";
      const eventId =
        typeof req.body?.eventId === "string" ? req.body.eventId.trim() : "";
      if (!ticketId && !eventId) {
        sendError(res, 400, "ticketId or eventId required");
        return;
      }
      const result = await unarchiveRememberedJob({
        memory,
        ticketId: ticketId || undefined,
        eventId: eventId || undefined,
      });
      if (result.error === "job not found") {
        sendError(res, 404, result.error);
        return;
      }
      res.json({ ok: true, ...result, ...(await statusPayload()) });
    } catch (error) {
      sendError(
        res,
        500,
        error instanceof Error ? error.message : "unarchive failed",
      );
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

  app.post("/api/operator/proposals/:id/decide", async (req, res) => {
    try {
      const action = String(req.body?.action ?? "");
      if (action !== "implement" && action !== "dismiss") {
        sendError(res, 400, 'action must be "implement" or "dismiss"');
        return;
      }
      const result = await decideProposal({
        id: String(req.params.id),
        action,
      });
      if (!result) {
        sendError(res, 404, "proposal not found");
        return;
      }
      res.json({ ok: true, ...result });
    } catch (error) {
      log.error("operator", "proposal decision failed", {
        error: error instanceof Error ? error.message : String(error),
      });
      sendError(res, 500, "proposal decision failed");
    }
  });

  app.post("/api/operator/radar/read", async (_req, res) => {
    try {
      const result = await runRadarRead();
      res.json({ ok: true, runtimeEnv: runtimeEnv(), ...result });
    } catch (error) {
      log.error("operator", "trend fetch failed", {
        error: error instanceof Error ? error.message : String(error),
      });
      sendError(res, 500, "trend fetch failed");
    }
  });

  app.get("/api/operator/skills", async (_req, res) => {
    try {
      res.json({
        ok: true,
        runtimeEnv: runtimeEnv(),
        points: await skillProofView(),
      });
    } catch (error) {
      log.error("operator", "skills failed", {
        error: error instanceof Error ? error.message : String(error),
      });
      sendError(res, 500, "skills failed");
    }
  });

  app.post("/api/operator/skills/revert", async (req, res) => {
    const skill = String(req.body?.skill ?? "");
    if (!/^[a-z0-9-]+$/.test(skill)) {
      sendError(res, 400, "unknown skill");
      return;
    }
    try {
      const result = await revertSkillText(skill);
      if (!result.ok) {
        sendError(res, 400, result.reason);
        return;
      }
      res.json({ ok: true, message: "The old text is back. The next ticket uses it." });
    } catch (error) {
      log.error("operator", "skill revert failed", {
        error: error instanceof Error ? error.message : String(error),
      });
      sendError(res, 500, "could not put the old text back");
    }
  });

  app.get("/api/operator/usage", async (req, res) => {
    try {
      const days = Number(req.query.days ?? 7);
      res.json(await buildUsageReport(Number.isFinite(days) ? days : 7));
    } catch (error) {
      log.error("operator", "usage failed", {
        error: error instanceof Error ? error.message : String(error),
      });
      sendError(res, 500, "usage failed");
    }
  });

  app.get("/", requireOperatorAuthUnlessHealth, (_req: Request, res: Response) => {
    res.type("html").send(OPERATOR_HTML);
  });
}
