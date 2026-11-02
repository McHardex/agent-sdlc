/**
 * Operator JSON API + HTML UI for workspaces and start/pause/stop.
 * Localhost only for v1 — no auth.
 */
import type { Express, Request, Response } from "express";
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
import { canUseJevAi } from "./jevAi.ts";
import { describePlugs, loadPlugs } from "./plugs.ts";
import { compactJobRecords, memory } from "./memory.ts";
import { resolveCloudAgentUrl } from "./cloudAgentUrl.ts";
import { listStacks, stackPositionLabel } from "./stack.ts";
import { fetchIssueMeta } from "./githubTitles.ts";
import { completeTaskSummary } from "./humanBrief.ts";
import type { JobRecord } from "./ports.ts";
import { log } from "./log.ts";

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
  const jobs = compactJobRecords(await memory.listJobs()).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
  const stacks = await listStacks();
  const stackByTicket = new Map(stacks.map((s) => [s.ticketId, s]));

  const latestJobs = jobs.slice(0, 40);
  const recentJobs = await Promise.all(
    latestJobs.map(async (job) => {
      const prUrl = /^https:\/\/github\.com\/.+\/pull\/\d+/i.test(job.detail)
        ? job.detail
        : null;
      const agentUrl = resolveCloudAgentUrl(job) ?? null;
      const stack = job.ticketId ? stackByTicket.get(job.ticketId) : undefined;
      const layerIndex = job.stackLayer;
      const stackLabel =
        stack && layerIndex != null
          ? stackPositionLabel(stack, layerIndex)
          : stack
            ? `${stack.ticketId} · stack ${stack.layers.length} layers`
            : null;
      const blurb = compactJobBlurb(job);
      let title: string | null = null;
      if (job.ticketId && job.repoUrl) {
        try {
          const meta = await fetchIssueMeta(job.repoUrl, job.ticketId);
          title = meta?.title?.trim() || null;
        } catch {
          title = null;
        }
      }
      if (!title && job.summary?.trim()) title = job.summary.trim().slice(0, 120);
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
        agentId: job.agentId ?? null,
        agentUrl,
        stackLabel,
        stackLayer: layerIndex ?? null,
        stackLayers: stack?.layers.length ?? null,
      };
    }),
  );
  return {
    ok: true,
    active,
    workspace: publicWorkspace(workspace),
    plugs,
    hasWebhookSecret: Boolean(settings.githubWebhookSecret),
    jobCount: jobs.length,
    maxConcurrentCoders: settings.maxConcurrentCoders,
    recentJobs,
    stacks: stacks.map((s) => ({
      ticketId: s.ticketId,
      githubStackNumber: s.githubStackNumber ?? null,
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
        if (!canUseJevAi(settings.jevApiKey)) {
          sendError(
            res,
            400,
            "JEV_API_KEY required (env or workspace) — TypeSafe Jev has no fallback",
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
      str("trackerLabel");
      str("jiraBaseUrl");
      str("jiraEmail");
      str("jiraJql");
      str("slackWebhookUrl");
      str("notifyWebhookUrl");

      // Secrets: only overwrite when a non-empty value is sent (UI leaves blank = keep).
      if (typeof body.jiraApiToken === "string" && body.jiraApiToken.trim()) {
        patch.jiraApiToken = body.jiraApiToken.trim();
      }
      if (typeof body.cursorApiKey === "string" && body.cursorApiKey.trim()) {
        patch.cursorApiKey = body.cursorApiKey.trim();
      }
      if (typeof body.jevApiKey === "string" && body.jevApiKey.trim()) {
        patch.jevApiKey = body.jevApiKey.trim();
      }
      if (
        typeof body.githubWebhookSecret === "string" &&
        body.githubWebhookSecret.trim()
      ) {
        patch.githubWebhookSecret = body.githubWebhookSecret.trim();
      }

      if (body.clearJiraApiToken === true) patch.jiraApiToken = "";
      if (body.clearCursorApiKey === true) patch.cursorApiKey = "";
      if (body.clearJevApiKey === true) patch.jevApiKey = "";
      if (body.clearGithubWebhookSecret === true) patch.githubWebhookSecret = "";
      if (body.clearSlackWebhookUrl === true) patch.slackWebhookUrl = "";
      if (body.clearNotifyWebhookUrl === true) patch.notifyWebhookUrl = "";
      if (body.clearTelegramBotToken === true) patch.telegramBotToken = "";
      if (body.clearTelegramChatId === true) patch.telegramChatId = "";

      if (typeof body.telegramBotToken === "string" && body.telegramBotToken.trim()) {
        patch.telegramBotToken = body.telegramBotToken.trim();
      }
      if (typeof body.telegramChatId === "string" && body.telegramChatId.trim()) {
        patch.telegramChatId = body.telegramChatId.trim();
      }

      if (body.tracker !== undefined) {
        const t = String(body.tracker) as TrackerKind;
        if (!["github", "jira", "none"].includes(t)) {
          sendError(res, 400, "invalid tracker");
          return;
        }
        patch.tracker = t;
      }
      if (body.notifier !== undefined) {
        const n = String(body.notifier) as NotifierKind;
        if (!["console", "telegram", "slack", "webhook"].includes(n)) {
          sendError(res, 400, "invalid notifier");
          return;
        }
        patch.notifier = n;
      }
      if (body.ciMode !== undefined) {
        const c = String(body.ciMode) as CiMode;
        if (!["github", "permissive"].includes(c)) {
          sendError(res, 400, "invalid ciMode");
          return;
        }
        patch.ciMode = c;
      }
      if (body.maxConcurrentCoders !== undefined) {
        patch.maxConcurrentCoders = Number(body.maxConcurrentCoders);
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

  app.get("/", (_req: Request, res: Response) => {
    res.type("html").send(OPERATOR_HTML);
  });
}

const OPERATOR_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>agent-sdlc</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500&family=Newsreader:opsz,wght@6..72,500;6..72,600&display=swap" rel="stylesheet" />
<style>
  :root {
    --ink: #12151c;
    --muted: #5a6472;
    --line: #d8dde6;
    --paper: #eef1f5;
    --panel: #ffffff;
    --accent: #2b5cff;
    --accent-soft: #e8eeff;
    --go: #1a7a4c;
    --pause: #9a6b00;
    --stop: #c0392b;
    --warn: #8a5a00;
    --font: "Figtree", system-ui, sans-serif;
    --display: "Newsreader", Georgia, serif;
    --mono: "IBM Plex Mono", ui-monospace, monospace;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    font-family: var(--font);
    color: var(--ink);
    background:
      radial-gradient(ellipse 70% 45% at 0% 0%, #dfe6f5 0%, transparent 55%),
      radial-gradient(ellipse 50% 35% at 100% 10%, #e4e9f0 0%, transparent 50%),
      var(--paper);
  }
  main {
    max-width: 720px;
    margin: 0 auto;
    padding: 2.5rem 1.25rem 5rem;
  }
  .brand {
    font-family: var(--display);
    font-size: clamp(2.1rem, 5vw, 2.75rem);
    font-weight: 600;
    letter-spacing: -0.03em;
    line-height: 1.05;
    margin: 0 0 0.5rem;
  }
  .lede {
    font-size: 1.05rem;
    line-height: 1.45;
    color: var(--muted);
    margin: 0 0 2rem;
    max-width: 36rem;
  }
  .control {
    padding: 1.35rem 0 1.75rem;
    border-bottom: 1px solid var(--line);
    margin-bottom: 1.75rem;
  }
  .control-top {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem 1rem;
    align-items: center;
    margin-bottom: 1rem;
  }
  .profile-name {
    font-size: 1.15rem;
    font-weight: 600;
    flex: 1;
    min-width: 8rem;
  }
  .state {
    font-size: 0.85rem;
    font-weight: 600;
    padding: 0.35rem 0.7rem;
    border: 1px solid var(--line);
    background: var(--panel);
  }
  .state.running { color: var(--go); border-color: #9dceb8; background: #e8f6ee; }
  .state.paused { color: var(--pause); border-color: #e0c97a; background: #fbf6e6; }
  .state.stopped { color: var(--muted); }
  .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
  button, select, input {
    font: inherit;
    border: 1px solid var(--line);
    background: var(--panel);
    color: var(--ink);
    padding: 0.55rem 0.85rem;
  }
  button { cursor: pointer; font-weight: 600; }
  button:hover:not(:disabled) { border-color: var(--ink); }
  button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  button.primary:hover:not(:disabled) { filter: brightness(1.06); border-color: var(--accent); }
  button.go { background: var(--go); border-color: var(--go); color: #fff; }
  button.pause { background: #f5e8b8; border-color: #d4b84a; color: #3d3008; }
  button.stop { background: var(--panel); border-color: var(--stop); color: var(--stop); }
  button:disabled { opacity: 0.4; cursor: not-allowed; }
  .hint { font-size: 0.88rem; color: var(--muted); margin: 0.75rem 0 0; line-height: 1.4; }
  .msg { font-size: 0.9rem; min-height: 1.25em; margin-top: 0.65rem; }
  .msg.err { color: var(--stop); }
  .msg.ok { color: var(--go); }

  section {
    margin-bottom: 2rem;
    padding-bottom: 1.75rem;
    border-bottom: 1px solid var(--line);
  }
  section:last-of-type { border-bottom: 0; }
  section h2 {
    font-size: 1.05rem;
    font-weight: 650;
    letter-spacing: -0.02em;
    margin: 0 0 0.35rem;
  }
  section .why {
    font-size: 0.9rem;
    color: var(--muted);
    margin: 0 0 1rem;
    line-height: 1.4;
  }

  .status-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.55rem;
  }
  .status-list li {
    display: grid;
    grid-template-columns: 9.5rem 1fr;
    gap: 0.75rem;
    font-size: 0.92rem;
    align-items: baseline;
  }
  .status-list .k {
    font-size: 0.88rem;
    color: var(--muted);
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
  }
  .status-list .v { word-break: break-word; font-weight: 500; }
  .status-list .v.ok { color: var(--go); }
  .status-list .v.bad { color: var(--stop); }
  .status-list .v.warn { color: var(--warn); }
  .tip {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1rem;
    height: 1rem;
    border-radius: 999px;
    border: 1px solid var(--line);
    background: var(--panel);
    color: var(--muted);
    font-size: 0.68rem;
    font-weight: 700;
    cursor: help;
    flex-shrink: 0;
  }
  .tip:hover, .tip:focus-visible {
    color: var(--accent);
    border-color: var(--accent);
    outline: none;
  }
  .tip[data-tip]::after {
    content: attr(data-tip);
    position: absolute;
    left: 50%;
    bottom: calc(100% + 0.4rem);
    transform: translateX(-50%);
    width: max-content;
    max-width: 16rem;
    padding: 0.45rem 0.55rem;
    background: var(--ink);
    color: #fff;
    font-size: 0.75rem;
    font-weight: 500;
    line-height: 1.35;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.12s ease;
    z-index: 5;
  }
  .tip:hover::after, .tip:focus-visible::after { opacity: 1; }

  .jobs-board {
    margin: 1rem 0 0;
    display: flex;
    flex-direction: column;
    gap: 1.15rem;
  }
  .jobs-group {
    min-width: 0;
  }
  .jobs-group h4 {
    margin: 0 0 0.5rem;
    font-family: "IBM Plex Sans", "Source Sans 3", system-ui, sans-serif;
    font-size: 0.72rem;
    font-weight: 650;
    letter-spacing: 0.04em;
    text-transform: lowercase;
    color: var(--muted);
  }
  .jobs-group h4 .n {
    font-weight: 500;
    opacity: 0.75;
  }
  .jobs {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(15.5rem, 1fr));
    gap: 0.55rem;
  }
  .jobs li {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.25rem 0.65rem;
    padding: 0.7rem 0.8rem;
    background: var(--panel);
    border: 1px solid var(--line);
    border-left: 3px solid var(--line);
    font-size: 0.88rem;
    min-width: 0;
  }
  .jobs li.g-needs { border-left-color: var(--warn); }
  .jobs li.g-active { border-left-color: var(--accent); }
  .jobs li.g-review { border-left-color: var(--go); }
  .jobs li.g-paused { border-left-color: #c4a35a; }
  .jobs li.g-done { border-left-color: #9aa3ad; }
  .jobs li.g-noise { border-left-color: #c9c2b8; opacity: 0.85; }
  .jobs .status {
    font-family: var(--mono);
    font-size: 0.68rem;
    font-weight: 500;
    color: var(--muted);
    align-self: start;
    padding-top: 0.2rem;
    white-space: nowrap;
  }
  .jobs .body { min-width: 0; }
  .jobs .ticket {
    font-weight: 650;
    letter-spacing: -0.015em;
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem 0.55rem;
    align-items: baseline;
  }
  .jobs .ticket .id { color: var(--ink); }
  .jobs .ticket .title {
    font-weight: 550;
    color: var(--ink);
    opacity: 0.92;
  }
  .jobs .blurb {
    margin: 0.28rem 0 0;
    color: var(--muted);
    font-size: 0.82rem;
    line-height: 1.35;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .jobs .detail {
    margin-top: 0.35rem;
    color: var(--muted);
    font-size: 0.78rem;
    line-height: 1.35;
    word-break: break-word;
  }
  .jobs .detail a.agent {
    font-weight: 650;
    color: var(--ink, #111);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .jobs .detail .stack {
    font-weight: 650;
    color: var(--ink, #111);
  }
  .jobs li.stack-card {
    grid-column: 1 / -1;
    grid-template-columns: auto 1fr;
  }
  .jobs .stack-meta {
    margin: 0.2rem 0 0;
    font-size: 0.75rem;
    color: var(--muted);
    font-family: var(--mono);
  }
  .stack-tree {
    list-style: none;
    margin: 0.5rem 0 0;
    padding: 0;
  }
  .stack-tree > li {
    position: relative;
    margin: 0;
    padding: 0.4rem 0.5rem 0.4rem calc(0.85rem + var(--depth, 0) * 0.95rem);
    background: transparent;
    border: none;
    border-left: none;
    display: block;
    font-size: 0.82rem;
    min-width: 0;
  }
  .stack-tree > li::before {
    content: "";
    position: absolute;
    left: calc(0.2rem + var(--depth, 0) * 0.95rem);
    top: 0;
    width: 0.55rem;
    height: 50%;
    border-left: 1px solid var(--line);
    border-bottom: 1px solid var(--line);
  }
  .stack-tree > li::after {
    content: "";
    position: absolute;
    left: calc(0.2rem + var(--depth, 0) * 0.95rem);
    top: 50%;
    bottom: 0;
    border-left: 1px solid var(--line);
  }
  .stack-tree > li:first-child::before {
    border-left: none;
    width: 0;
  }
  .stack-tree > li:last-child::after { display: none; }
  .stack-tree .layer-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.55rem;
    align-items: baseline;
  }
  .stack-tree .layer-idx {
    font-family: var(--mono);
    font-size: 0.68rem;
    font-weight: 650;
    color: var(--muted);
  }
  .stack-tree .layer-title {
    font-weight: 550;
    color: var(--ink);
  }
  .stack-tree .layer-status {
    font-family: var(--mono);
    font-size: 0.68rem;
    color: var(--muted);
  }
  .stack-tree .layer-links {
    width: 100%;
    margin-top: 0.15rem;
    font-size: 0.75rem;
    color: var(--muted);
  }
  .stack-tree .layer-links a.agent {
    font-weight: 650;
    color: var(--ink);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .jobs a { color: var(--accent); }
  .jobs-empty {
    margin: 1rem 0 0;
    font-size: 0.9rem;
    color: var(--muted);
  }
  @media (max-width: 520px) {
    .jobs { grid-template-columns: 1fr; }
    .jobs li { grid-template-columns: 1fr; }
  }

  .row { display: flex; flex-wrap: wrap; gap: 0.55rem; align-items: center; }
  .grow { flex: 1; min-width: 140px; }

  .group {
    margin: 0 0 1rem;
    padding: 1rem 1rem 1rem 1.1rem;
    background: var(--panel);
    border: 1px solid var(--line);
    border-left: 3px solid var(--accent);
  }
  .group h3 {
    font-size: 1rem;
    font-weight: 650;
    margin: 0 0 0.25rem;
    letter-spacing: -0.01em;
  }
  .group .why {
    margin: 0 0 0.85rem;
  }
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.75rem 1rem;
  }
  @media (max-width: 640px) {
    .grid { grid-template-columns: 1fr; }
    .status-list li { grid-template-columns: 1fr; gap: 0.15rem; }
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    font-size: 0.85rem;
    color: var(--muted);
  }
  label input, label select { font-size: 0.92rem; color: var(--ink); width: 100%; }
  .field-note {
    font-size: 0.78rem;
    line-height: 1.35;
    color: var(--muted);
  }
  .field-note.on { color: var(--go); }
  .field-note.off { color: var(--muted); }
  .chip-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.35rem 0.7rem;
    background: var(--accent-soft);
    border: 1px solid #c5d0f5;
    color: var(--ink);
    font-size: 0.88rem;
    font-weight: 600;
    font-family: var(--mono);
    user-select: none;
    pointer-events: none;
  }
  .chip-lock {
    font-size: 0.7rem;
    font-weight: 500;
    font-family: var(--font);
    color: var(--muted);
  }
  .chip-help {
    flex: 1;
    min-width: 12rem;
    font-size: 0.8rem;
    color: var(--muted);
    line-height: 1.35;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0,0,0,0);
    border: 0;
  }
  .dep { display: none; }
  .dep.show { display: contents; }
  .dep.show > label { display: flex; }
</style>
</head>
<body>
<main>
  <h1 class="brand">agent-sdlc</h1>
  <p class="lede">Always-on coding manager. It watches tickets, decides with Jev, runs Cursor Cloud Agents, and pings you when something needs a look.</p>

  <div class="control">
    <div class="control-top">
      <span id="runState" class="state stopped">stopped</span>
      <span id="wsName" class="profile-name"></span>
      <div class="actions">
        <button type="button" class="go" id="btnStart">Start</button>
        <button type="button" class="pause" id="btnPause">Pause</button>
        <button type="button" class="stop" id="btnStop">Stop</button>
      </div>
    </div>
    <p class="hint">Start accepts new tickets and review follow-ups. Pause or Stop blocks new work; anything already coding can finish.</p>
    <div id="runMsg" class="msg"></div>
  </div>

  <section>
    <h2>Right now</h2>
    <p class="why">What this profile is using. Hover the ? next to each label for a plain-English explanation. Gaps usually mean something is missing in Settings below.</p>
    <ul id="plugs" class="status-list"><li><span class="k">Status</span><span class="v">Loading…</span></li></ul>
    <h3 style="font-size:1rem;font-weight:650;margin:1.35rem 0 0.35rem;letter-spacing:-0.01em">Remembered jobs</h3>
    <p class="why">Grouped by status — title and a short summary so you can scan what is live.</p>
    <div id="jobsList" class="jobs-board"></div>
    <p id="jobsEmpty" class="jobs-empty" hidden>Jobs list is empty — Start the manager to fill it.</p>
  </section>

  <section>
    <h2>Profiles</h2>
    <p class="why">One profile is enough for most people. Add another only when you need a different repo, ticket source, or alert channel. Each profile keeps its own job history. Switching stops the manager first.</p>
    <div class="row" style="margin-bottom:0.75rem">
      <select id="wsSelect" class="grow" aria-label="Profile"></select>
      <button type="button" id="btnActivate">Use this profile</button>
    </div>
    <div class="row">
      <input id="newName" class="grow" placeholder="Name (e.g. side-project)" />
      <input id="newRepo" class="grow" placeholder="Repo URL (optional)" />
      <button type="button" class="primary" id="btnCreate">Add profile</button>
    </div>
    <div id="wsMsg" class="msg"></div>
  </section>

  <section>
    <h2>Settings</h2>
    <p class="why">These belong to the active profile. Leave a secret blank to keep what you already saved. If this profile has nothing saved, a shared app default may be used instead.</p>
    <form id="settingsForm">
      <div class="group">
        <h3>This profile</h3>
        <p class="why">Name it something you will recognize in the list above.</p>
        <div class="grid">
          <label>Name <input name="name" required /></label>
          <label>Git repo to code in <input name="codingRepoUrl" placeholder="https://github.com/you/repo.git" /></label>
          <label>Concurrent coding slots
            <input name="maxConcurrentCoders" type="number" min="1" max="10" step="1" value="3" />
            <span class="field-note">How many Cloud Agents may code at once (1–10). Default 3. Priority and dependencies still decide which tickets fill the slots.</span>
          </label>
        </div>
      </div>

      <div class="group">
        <h3>Tickets</h3>
        <p class="why">Where new work comes from. On GitHub, only issues with this label are picked up.</p>
        <div class="grid">
          <label>Ticket source
            <select name="tracker" id="trackerSelect">
              <option value="github">GitHub Issues</option>
              <option value="jira">Jira</option>
              <option value="none">None</option>
            </select>
          </label>
          <div id="labelTrackerLabel">
            <span class="field-note" style="display:block;margin-bottom:0.35rem">Issue label to watch</span>
            <div class="chip-row">
              <span class="chip" id="trackerLabelChip" aria-hidden="true">agent</span>
              <span class="chip-lock">fixed</span>
              <span class="chip-help">Kept stable on purpose. Changing it would leave old issues behind unless you retag them all.</span>
            </div>
            <input class="sr-only" name="trackerLabel" id="trackerLabelInput" value="agent" readonly tabindex="-1" />
          </div>
          <div class="dep" id="depJira">
            <label>Jira site URL <input name="jiraBaseUrl" placeholder="https://….atlassian.net" /></label>
            <label>Jira email <input name="jiraEmail" /></label>
            <label>Jira API token <input name="jiraApiToken" type="password" autocomplete="off" placeholder="Leave blank to keep the saved token" />
              <span class="field-note" data-flag="hasJiraApiToken"></span>
            </label>
            <label>Which Jira issues (JQL) <input name="jiraJql" /></label>
          </div>
        </div>
      </div>

      <div class="group">
        <h3>Alerts</h3>
        <p class="why">How you hear about a ready PR or a question that needs you.</p>
        <div class="grid">
          <label>Send alerts to
            <select name="notifier" id="notifierSelect">
              <option value="console">This computer’s terminal only</option>
              <option value="telegram">Telegram</option>
              <option value="slack">Slack</option>
              <option value="webhook">A webhook URL</option>
            </select>
          </label>
          <div class="dep" id="depTelegram">
            <label>Telegram bot token <input name="telegramBotToken" type="password" autocomplete="off" placeholder="Leave blank to keep the saved token" />
              <span class="field-note" data-flag="hasTelegramBotToken"></span>
            </label>
            <label>Telegram chat id <input name="telegramChatId" placeholder="Run: npx tsx src/telegramChatId.ts" />
              <span class="field-note" data-flag="hasTelegramChatId"></span>
            </label>
          </div>
          <div class="dep" id="depSlack">
            <label>Slack webhook URL <input name="slackWebhookUrl" type="password" autocomplete="off" placeholder="Leave blank to keep the saved URL" />
              <span class="field-note" data-flag="hasSlackWebhook"></span>
            </label>
          </div>
          <div class="dep" id="depWebhook">
            <label>Webhook URL <input name="notifyWebhookUrl" type="password" autocomplete="off" placeholder="Leave blank to keep the saved URL" />
              <span class="field-note" data-flag="hasNotifyWebhook"></span>
            </label>
          </div>
        </div>
      </div>

      <div class="group">
        <h3>Pull request checks</h3>
        <p class="why">Whether the manager waits on GitHub CI before treating a PR as ready.</p>
        <div class="grid">
          <label>CI mode
            <select name="ciMode">
              <option value="github">Use GitHub Checks</option>
              <option value="permissive">Skip checks (always treat as pass)</option>
            </select>
          </label>
        </div>
      </div>

      <div class="group">
        <h3>API keys</h3>
        <p class="why">Needed to code (Cursor), decide (Jev), and optionally receive GitHub webhooks. Paste here only when this profile should use different keys than the app default.</p>
        <div class="grid">
          <label>Cursor API key <input name="cursorApiKey" type="password" autocomplete="off" placeholder="Leave blank to keep the saved key" />
            <span class="field-note" data-flag="hasCursorApiKey"></span>
          </label>
          <label>Jev API key (TypeSafe) <input name="jevApiKey" type="password" autocomplete="off" placeholder="Leave blank to keep the saved key" />
            <span class="field-note" data-flag="hasJevApiKey"></span>
          </label>
          <label>GitHub webhook secret <input name="githubWebhookSecret" type="password" autocomplete="off" placeholder="Optional — leave blank to keep" />
            <span class="field-note" data-flag="hasGithubWebhookSecret"></span>
          </label>
        </div>
      </div>

      <div class="row">
        <button type="submit" class="primary">Save settings</button>
        <button type="button" id="btnTestNotify">Send a test alert</button>
      </div>
      <div id="settingsMsg" class="msg"></div>
    </form>
  </section>
</main>
<script>
async function api(path, opts) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(opts?.headers || {}) },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || res.statusText);
  return data;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function setMsg(id, text, ok) {
  const el = document.getElementById(id);
  el.textContent = text || "";
  el.className = "msg " + (ok === true ? "ok" : ok === false ? "err" : "");
}

function syncDeps() {
  const tracker = document.getElementById("trackerSelect").value;
  const notifier = document.getElementById("notifierSelect").value;
  document.getElementById("depJira").classList.toggle("show", tracker === "jira");
  const labelBlock = document.getElementById("labelTrackerLabel");
  if (labelBlock) labelBlock.style.display = tracker === "github" ? "" : "none";
  document.getElementById("depTelegram").classList.toggle("show", notifier === "telegram");
  document.getElementById("depSlack").classList.toggle("show", notifier === "slack");
  document.getElementById("depWebhook").classList.toggle("show", notifier === "webhook");
}

function fillSettings(ws) {
  const form = document.getElementById("settingsForm");
  for (const key of ["name","codingRepoUrl","tracker","trackerLabel","jiraBaseUrl","jiraEmail","jiraJql","notifier","ciMode"]) {
    if (form[key]) form[key].value = ws[key] ?? "";
  }
  if (form.maxConcurrentCoders) {
    const n = Number(ws.maxConcurrentCoders);
    form.maxConcurrentCoders.value = Number.isFinite(n) ? String(n) : "3";
  }
  if (form.telegramChatId) form.telegramChatId.value = ws.telegramChatIdPublic || "";
  for (const flag of form.querySelectorAll("[data-flag]")) {
    const k = flag.getAttribute("data-flag");
    const on = Boolean(ws[k]);
    flag.className = "field-note " + (on ? "on" : "off");
    flag.textContent = on
      ? "Saved on this profile."
      : "Not saved on this profile — a shared app default may be used.";
  }
  form.jiraApiToken.value = "";
  form.telegramBotToken.value = "";
  form.slackWebhookUrl.value = "";
  form.notifyWebhookUrl.value = "";
  form.cursorApiKey.value = "";
  form.jevApiKey.value = "";
  form.githubWebhookSecret.value = "";
  const label = (ws.trackerLabel || "agent").trim() || "agent";
  form.trackerLabel.value = label;
  const chip = document.getElementById("trackerLabelChip");
  if (chip) chip.textContent = label;
  form.dataset.id = ws.id;
  syncDeps();
}

function clsForPlug(key, value) {
  const v = String(value || "");
  if (/missing|none|^—$/i.test(v)) return "bad";
  if (key === "Alerts" && (v === "console" || /not configured/i.test(v))) return "warn";
  if (key === "Who decides" && /typesafe/i.test(v)) return "ok";
  if (key === "Who writes code" && /cursor/i.test(v)) return "ok";
  if (key === "Alerts" && /^(telegram|slack|webhook)$/i.test(v)) return "ok";
  return "";
}

function renderStatus(data) {
  const st = data.active.runState;
  const badge = document.getElementById("runState");
  badge.textContent = st;
  badge.className = "state " + st;
  document.getElementById("wsName").textContent = data.workspace.name;
  const p = data.plugs;
  const rows = [
    ["Profile", p.workspace, "Which settings bundle is active right now."],
    ["Code repo", p.codingRepoUrl || "—", "The GitHub repository Cloud Agents open pull requests against."],
    ["Ticket source", p.tickets, "Where new work is listed — usually GitHub Issues on that repo, or Jira."],
    ["How tickets arrive", p.ticketIntake, "How the manager learns about new tickets: live GitHub webhooks and/or a timed backup poll."],
    ["Who writes code", p.coder, "The coding engine. Cursor Cloud Agents implement the ticket and open the PR."],
    ["Who decides", p.judgment, "Jev (TypeSafe) judges tickets, reviews, and soft CI so we don't wake the coder for noise."],
    ["Alerts", p.alerts, "Where you get pinged when a PR is ready or the manager needs a decision from you."],
    ["PR checks", p.checks, "How CI on the pull request is read — GitHub Checks, with Jev only when a result is unclear."],
  ];
  document.getElementById("plugs").innerHTML = rows.map(([k, v, tip]) => {
    const c = clsForPlug(k, v);
    return (
      "<li><span class=\\"k\\">" +
      k +
      ' <button type="button" class="tip" data-tip="' +
      tip.replace(/"/g, "&quot;") +
      '" aria-label="About ' +
      k +
      '">?</button></span><span class="v' +
      (c ? " " + c : "") +
      '">' +
      v +
      "</span></li>"
    );
  }).join("");

  const jobs = Array.isArray(data.recentJobs) ? data.recentJobs : [];
  const stacks = Array.isArray(data.stacks) ? data.stacks : [];
  const stackByTicket = {};
  for (const s of stacks) {
    if (s && s.ticketId) stackByTicket[s.ticketId] = s;
  }
  const list = document.getElementById("jobsList");
  const empty = document.getElementById("jobsEmpty");
  if (jobs.length === 0 && stacks.length === 0) {
    list.innerHTML = "";
    empty.hidden = false;
  } else {
    empty.hidden = true;
    const groups = [
      { id: "needs", title: "Needs you", match: (s) => s === "needs_you", cls: "g-needs" },
      { id: "active", title: "Running / queued", match: (s) => s === "running" || s === "queued", cls: "g-active" },
      { id: "review", title: "Review ready", match: (s) => s === "pr_opened" || s === "ci_green" || s === "needs_review", cls: "g-review" },
      { id: "paused", title: "Paused", match: (s) => s === "pr_paused" || s === "paused_budget", cls: "g-paused" },
      { id: "done", title: "Closed", match: (s) => s === "pr_closed" || s === "merged", cls: "g-done" },
      { id: "noise", title: "Ignored / abandoned", match: (s) => /^ignored_/.test(s) || s === "abandoned", cls: "g-noise" },
    ];

    function attentionStatus(jobStatuses, stack) {
      const statuses = jobStatuses.slice();
      if (stack && Array.isArray(stack.layers)) {
        for (const layer of stack.layers) {
          const ls = String(layer.status || "");
          if (ls === "coding") statuses.push("running");
          else if (ls === "blocked") statuses.push("needs_you");
          else if (ls === "ci_green" || ls === "needs_review" || ls === "pr_opened") statuses.push(ls);
          else if (ls === "merged") statuses.push("merged");
        }
      }
      for (const g of groups) {
        if (statuses.some((s) => g.match(String(s || "")))) return g.id;
      }
      return "review";
    }

    function renderSoloJob(job, cls) {
      const who = job.ticketId || "untitled";
      const status = String(job.status || "").replace(/_/g, " ");
      const title = job.title ? String(job.title) : "";
      const blurb = job.blurb ? String(job.blurb) : "";
      const links = [];
      if (job.agentUrl) {
        links.push(
          '<a class="agent" href="' + escapeHtml(job.agentUrl) + '" target="_blank" rel="noopener">Cloud Agent</a>',
        );
      }
      if (job.prUrl) {
        links.push(
          '<a href="' + escapeHtml(job.prUrl) + '" target="_blank" rel="noopener">PR</a>',
        );
      }
      return (
        '<li class="' + cls + '">' +
        '<span class="status">' + escapeHtml(status) + "</span>" +
        '<div class="body">' +
        '<div class="ticket"><span class="id">' + escapeHtml(who) + "</span>" +
        (title ? '<span class="title">' + escapeHtml(title) + "</span>" : "") +
        "</div>" +
        (blurb ? '<p class="blurb">' + escapeHtml(blurb) + "</p>" : "") +
        (links.length ? '<div class="detail">' + links.join(" · ") + "</div>" : "") +
        "</div></li>"
      );
    }

    function renderStackCard(stack, relatedJobs, cls) {
      const who = stack.ticketId;
      const titled = relatedJobs.find((j) => j.title) || relatedJobs[0];
      const title = titled && titled.title ? String(titled.title) : "";
      const blurb = titled && titled.blurb ? String(titled.blurb) : "";
      const stackNum = stack.githubStackNumber
        ? "GitHub stack #" + stack.githubStackNumber
        : "Native stack";
      const layers = Array.isArray(stack.layers) ? stack.layers.slice() : [];
      layers.sort((a, b) => (a.index || 0) - (b.index || 0));
      const tree = layers.map((layer, i) => {
        const st = String(layer.status || "").replace(/_/g, " ");
        const links = [];
        if (layer.agentUrl) {
          links.push(
            '<a class="agent" href="' + escapeHtml(layer.agentUrl) + '" target="_blank" rel="noopener">Cloud Agent</a>',
          );
        }
        if (layer.prUrl) {
          const m = String(layer.prUrl).match(/\\/pull\\/(\\d+)/);
          const label = m ? "PR #" + m[1] : "PR";
          links.push(
            '<a href="' + escapeHtml(layer.prUrl) + '" target="_blank" rel="noopener">' + label + "</a>",
          );
        }
        return (
          '<li style="--depth:' + i + '">' +
          '<div class="layer-row">' +
          '<span class="layer-idx">L' + escapeHtml(String(layer.index)) + "/" + layers.length + "</span>" +
          '<span class="layer-title">' + escapeHtml(layer.title || "layer") + "</span>" +
          '<span class="layer-status">' + escapeHtml(st) + "</span>" +
          "</div>" +
          (links.length ? '<div class="layer-links">' + links.join(" · ") + "</div>" : "") +
          "</li>"
        );
      }).join("");
      const headlineStatus = String(
        relatedJobs[0] && relatedJobs[0].status
          ? relatedJobs[0].status
          : (layers.find((l) => l.status !== "merged" && l.status !== "planned") || layers[layers.length - 1] || {}).status || "stack",
      ).replace(/_/g, " ");
      return (
        '<li class="' + cls + ' stack-card">' +
        '<span class="status">' + escapeHtml(headlineStatus) + "</span>" +
        '<div class="body">' +
        '<div class="ticket"><span class="id">' + escapeHtml(who) + "</span>" +
        (title ? '<span class="title">' + escapeHtml(title) + "</span>" : "") +
        "</div>" +
        '<div class="stack-meta">' + escapeHtml(stackNum) + " · " + layers.length + " layers</div>" +
        (blurb ? '<p class="blurb">' + escapeHtml(blurb) + "</p>" : "") +
        '<ul class="stack-tree">' + tree + "</ul>" +
        "</div></li>"
      );
    }

    const usedJobs = new Set();
    const usedStacks = new Set();
    list.innerHTML = groups.map((g) => {
      const items = [];

      for (const stack of stacks) {
        if (!stack || !stack.ticketId || usedStacks.has(stack.ticketId)) continue;
        const related = jobs.filter((j) => j.ticketId === stack.ticketId);
        const groupId = attentionStatus(
          related.map((j) => String(j.status || "")),
          stack,
        );
        if (groupId !== g.id) continue;
        usedStacks.add(stack.ticketId);
        related.forEach((j) => usedJobs.add(j));
        items.push(renderStackCard(stack, related, g.cls));
      }

      for (const job of jobs) {
        if (usedJobs.has(job)) continue;
        if (job.ticketId && stackByTicket[job.ticketId]) continue;
        if (!g.match(String(job.status || ""))) continue;
        usedJobs.add(job);
        items.push(renderSoloJob(job, g.cls));
      }

      if (items.length === 0) return "";
      return (
        '<div class="jobs-group">' +
        "<h4>" + escapeHtml(g.title) + ' <span class="n">(' + items.length + ")</span></h4>" +
        '<ul class="jobs">' + items.join("") + "</ul></div>"
      );
    }).join("");
  }

  fillSettings(data.workspace);
  document.getElementById("btnStart").disabled = st === "running";
  document.getElementById("btnPause").disabled = st !== "running";
  document.getElementById("btnStop").disabled = st === "stopped";
}

async function refreshWorkspaces(activeId) {
  const data = await api("/api/operator/workspaces");
  const sel = document.getElementById("wsSelect");
  sel.innerHTML = "";
  for (const w of data.workspaces) {
    const opt = document.createElement("option");
    opt.value = w.id;
    opt.textContent = w.name + (w.id === data.active.workspaceId ? " — active" : "");
    if (w.id === (activeId || data.active.workspaceId)) opt.selected = true;
    sel.appendChild(opt);
  }
}

async function refresh() {
  const data = await api("/api/operator/status");
  renderStatus(data);
  await refreshWorkspaces(data.active.workspaceId);
}

document.getElementById("trackerSelect").onchange = syncDeps;
document.getElementById("notifierSelect").onchange = syncDeps;

document.getElementById("btnStart").onclick = async () => {
  try {
    setMsg("runMsg", "");
    const data = await api("/api/operator/run", { method: "POST", body: JSON.stringify({ action: "start" }) });
    renderStatus(data);
    setMsg("runMsg", "Listening for tickets and reviews.", true);
  } catch (e) { setMsg("runMsg", e.message, false); }
};
document.getElementById("btnPause").onclick = async () => {
  try {
    const data = await api("/api/operator/run", { method: "POST", body: JSON.stringify({ action: "pause" }) });
    renderStatus(data);
    setMsg("runMsg", "Paused — no new work accepted.", true);
  } catch (e) { setMsg("runMsg", e.message, false); }
};
document.getElementById("btnStop").onclick = async () => {
  try {
    const data = await api("/api/operator/run", { method: "POST", body: JSON.stringify({ action: "stop" }) });
    renderStatus(data);
    setMsg("runMsg", "Stopped.", true);
  } catch (e) { setMsg("runMsg", e.message, false); }
};

document.getElementById("btnActivate").onclick = async () => {
  try {
    setMsg("wsMsg", "");
    const id = document.getElementById("wsSelect").value;
    const data = await api("/api/operator/workspaces/" + id + "/activate", { method: "POST", body: "{}" });
    renderStatus(data);
    await refreshWorkspaces(id);
    setMsg("wsMsg", "Switched. Previous profile’s job history is still on disk.", true);
  } catch (e) { setMsg("wsMsg", e.message, false); }
};

document.getElementById("btnCreate").onclick = async () => {
  try {
    setMsg("wsMsg", "");
    const name = document.getElementById("newName").value.trim();
    const codingRepoUrl = document.getElementById("newRepo").value.trim();
    if (!name) throw new Error("Give the profile a name");
    await api("/api/operator/workspaces", {
      method: "POST",
      body: JSON.stringify({ name, codingRepoUrl }),
    });
    document.getElementById("newName").value = "";
    document.getElementById("newRepo").value = "";
    await refreshWorkspaces();
    setMsg("wsMsg", "Added. Select it and click “Use this profile” when you want it active.", true);
  } catch (e) { setMsg("wsMsg", e.message, false); }
};

document.getElementById("settingsForm").onsubmit = async (ev) => {
  ev.preventDefault();
  try {
    setMsg("settingsMsg", "");
    const form = ev.target;
    const id = form.dataset.id;
    const body = {
      name: form.name.value,
      codingRepoUrl: form.codingRepoUrl.value,
      maxConcurrentCoders: Number(form.maxConcurrentCoders && form.maxConcurrentCoders.value),
      tracker: form.tracker.value,
      trackerLabel: form.trackerLabel.value,
      jiraBaseUrl: form.jiraBaseUrl.value,
      jiraEmail: form.jiraEmail.value,
      jiraJql: form.jiraJql.value,
      notifier: form.notifier.value,
      ciMode: form.ciMode.value,
      telegramChatId: form.telegramChatId.value.trim(),
    };
    if (form.jiraApiToken.value.trim()) body.jiraApiToken = form.jiraApiToken.value.trim();
    if (form.telegramBotToken.value.trim()) body.telegramBotToken = form.telegramBotToken.value.trim();
    if (form.slackWebhookUrl.value.trim()) body.slackWebhookUrl = form.slackWebhookUrl.value.trim();
    if (form.notifyWebhookUrl.value.trim()) body.notifyWebhookUrl = form.notifyWebhookUrl.value.trim();
    if (form.cursorApiKey.value.trim()) body.cursorApiKey = form.cursorApiKey.value.trim();
    if (form.jevApiKey.value.trim()) body.jevApiKey = form.jevApiKey.value.trim();
    if (form.githubWebhookSecret.value.trim()) body.githubWebhookSecret = form.githubWebhookSecret.value.trim();
    await api("/api/operator/workspaces/" + id, { method: "PUT", body: JSON.stringify(body) });
    await refresh();
    setMsg("settingsMsg", "Saved.", true);
  } catch (e) { setMsg("settingsMsg", e.message, false); }
};

document.getElementById("btnTestNotify").onclick = async () => {
  try {
    setMsg("settingsMsg", "");
    const data = await api("/api/operator/test-notify", { method: "POST", body: "{}" });
    setMsg("settingsMsg", "Test sent via " + data.alerts + ".", true);
  } catch (e) { setMsg("settingsMsg", e.message, false); }
};

refresh().catch((e) => setMsg("runMsg", e.message, false));
setInterval(() => refresh().catch(() => {}), 15000);
</script>
</body>
</html>
`;
