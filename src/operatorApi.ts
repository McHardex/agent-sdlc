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
  type JevMode,
  type NotifierKind,
  type RunState,
  type TrackerKind,
  type WorkspaceConfig,
} from "./workspace.ts";
import { describePlugs } from "./plugs.ts";
import { memory } from "./memory.ts";
import { log } from "./log.ts";

function sendError(res: Response, status: number, error: string) {
  res.status(status).json({ ok: false, error });
}

async function statusPayload() {
  await ensureDefaultWorkspace();
  const active = await getActive();
  const workspace = await getActiveWorkspace();
  const plugs = await describePlugs();
  const settings = await getEffectiveSettings();
  const jobs = await memory.listJobs();
  return {
    ok: true,
    active,
    workspace: publicWorkspace(workspace),
    plugs,
    hasWebhookSecret: Boolean(settings.githubWebhookSecret),
    jobCount: jobs.length,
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
      const ws = await getActiveWorkspace();
      if (runState === "running" && !ws.codingRepoUrl.trim()) {
        const settings = await getEffectiveSettings();
        if (!settings.codingRepoUrl.trim()) {
          sendError(
            res,
            400,
            "Set codingRepoUrl on the workspace before starting",
          );
          return;
        }
      }
      const active = await setRunState(runState);
      log.info("operator", `Run state → ${runState}`, {
        workspace: active.workspaceId,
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
        if (!["console", "slack", "webhook"].includes(n)) {
          sendError(res, 400, "invalid notifier");
          return;
        }
        patch.notifier = n;
      }
      if (body.jevMode !== undefined) {
        const m = String(body.jevMode) as JevMode;
        if (!["auto", "rules"].includes(m)) {
          sendError(res, 400, "invalid jevMode");
          return;
        }
        patch.jevMode = m;
      }

      const ws = await updateWorkspace(id, patch);
      log.info("operator", "Updated workspace", { id: ws.id });
      res.json({ ok: true, workspace: publicWorkspace(ws) });
    } catch (error) {
      const message = error instanceof Error ? error.message : "update failed";
      sendError(res, /not found/.test(message) ? 404 : 500, message);
    }
  });

  app.post("/api/operator/workspaces/:id/activate", async (req, res) => {
    try {
      const active = await activateWorkspace(String(req.params.id));
      log.info("operator", "Activated workspace (stopped)", {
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
<title>Agent SDLC — Operator</title>
<style>
  :root {
    --bg: #0f1419;
    --panel: #1a2332;
    --border: #2d3a4f;
    --text: #e7ecf3;
    --muted: #8b9bb4;
    --accent: #3d9cf0;
    --go: #3ecf8e;
    --pause: #e6b84d;
    --stop: #e85d5d;
    --font: "IBM Plex Sans", "Segoe UI", system-ui, sans-serif;
    --mono: "IBM Plex Mono", ui-monospace, monospace;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    font-family: var(--font);
    color: var(--text);
    background:
      radial-gradient(ellipse 80% 50% at 10% -10%, #1a3a5c 0%, transparent 55%),
      radial-gradient(ellipse 60% 40% at 100% 0%, #1e2d22 0%, transparent 45%),
      var(--bg);
  }
  main {
    max-width: 920px;
    margin: 0 auto;
    padding: 2rem 1.25rem 4rem;
  }
  h1 {
    font-size: 1.5rem;
    font-weight: 600;
    letter-spacing: -0.02em;
    margin: 0 0 0.25rem;
  }
  .sub { color: var(--muted); font-size: 0.9rem; margin-bottom: 1.75rem; }
  section {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 1.25rem 1.35rem;
    margin-bottom: 1rem;
  }
  section h2 {
    font-size: 0.75rem;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--muted);
    margin: 0 0 0.85rem;
    font-weight: 600;
  }
  .row { display: flex; flex-wrap: wrap; gap: 0.6rem; align-items: center; }
  .grow { flex: 1; min-width: 160px; }
  button, select, input, textarea {
    font: inherit;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: #121a26;
    color: var(--text);
    padding: 0.5rem 0.75rem;
  }
  button { cursor: pointer; font-weight: 550; }
  button:hover { filter: brightness(1.08); }
  button.primary { background: var(--accent); border-color: transparent; color: #fff; }
  button.go { background: var(--go); border-color: transparent; color: #0a1a12; }
  button.pause { background: var(--pause); border-color: transparent; color: #1a1408; }
  button.stop { background: var(--stop); border-color: transparent; color: #fff; }
  button:disabled { opacity: 0.45; cursor: not-allowed; filter: none; }
  label {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    font-size: 0.8rem;
    color: var(--muted);
    margin-bottom: 0.75rem;
  }
  label input, label select, label textarea { font-size: 0.9rem; color: var(--text); }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0.75rem 1rem; }
  @media (max-width: 640px) { .grid { grid-template-columns: 1fr; } }
  .state {
    font-family: var(--mono);
    font-size: 0.95rem;
    padding: 0.35rem 0.65rem;
    border-radius: 999px;
    border: 1px solid var(--border);
  }
  .state.running { color: var(--go); border-color: #2a6b4e; }
  .state.paused { color: var(--pause); border-color: #6b5a2a; }
  .state.stopped { color: var(--muted); }
  .plugs {
    font-family: var(--mono);
    font-size: 0.78rem;
    color: var(--muted);
    line-height: 1.55;
  }
  .plugs strong { color: var(--text); font-weight: 500; }
  .hint { font-size: 0.8rem; color: var(--muted); margin-top: 0.5rem; }
  .msg { font-size: 0.85rem; min-height: 1.2em; margin-top: 0.5rem; }
  .msg.err { color: var(--stop); }
  .msg.ok { color: var(--go); }
  .secret-flag { font-size: 0.75rem; color: var(--go); }
</style>
</head>
<body>
<main>
  <h1>Agent SDLC</h1>
  <p class="sub">One active workspace. Start when you want tickets coded. Switch profiles without losing history.</p>

  <section>
    <h2>Run</h2>
    <div class="row">
      <span id="runState" class="state stopped">stopped</span>
      <span id="wsName" class="grow" style="font-weight:550"></span>
      <button type="button" class="go" id="btnStart">Start</button>
      <button type="button" class="pause" id="btnPause">Pause</button>
      <button type="button" class="stop" id="btnStop">Stop</button>
    </div>
    <p class="hint">Pause/stop: no new intake or follow-ups. In-flight jobs can finish.</p>
    <div id="runMsg" class="msg"></div>
  </section>

  <section>
    <h2>Connected pieces</h2>
    <div id="plugs" class="plugs">Loading…</div>
  </section>

  <section>
    <h2>Workspaces</h2>
    <div class="row" style="margin-bottom:0.85rem">
      <select id="wsSelect" class="grow"></select>
      <button type="button" id="btnActivate">Switch (stops)</button>
    </div>
    <div class="row">
      <input id="newName" class="grow" placeholder="New workspace name" />
      <input id="newRepo" class="grow" placeholder="coding repo (owner/name or git URL)" />
      <button type="button" class="primary" id="btnCreate">Create</button>
    </div>
    <div id="wsMsg" class="msg"></div>
  </section>

  <section>
    <h2>Active workspace settings</h2>
    <form id="settingsForm">
      <div class="grid">
        <label>Name <input name="name" required /></label>
        <label>Coding repo URL <input name="codingRepoUrl" placeholder="https://github.com/org/repo.git" /></label>
        <label>Tracker
          <select name="tracker">
            <option value="github">GitHub Issues</option>
            <option value="jira">Jira</option>
            <option value="none">None</option>
          </select>
        </label>
        <label>Tracker label <input name="trackerLabel" placeholder="agent" /></label>
        <label>Jira base URL <input name="jiraBaseUrl" /></label>
        <label>Jira email <input name="jiraEmail" /></label>
        <label>Jira API token <input name="jiraApiToken" type="password" autocomplete="off" placeholder="leave blank to keep" />
          <span class="secret-flag" data-flag="hasJiraApiToken"></span>
        </label>
        <label>Jira JQL <input name="jiraJql" /></label>
        <label>Notifier
          <select name="notifier">
            <option value="console">Console</option>
            <option value="slack">Slack</option>
            <option value="webhook">Webhook</option>
          </select>
        </label>
        <label>Slack webhook URL <input name="slackWebhookUrl" type="password" autocomplete="off" placeholder="leave blank to keep" />
          <span class="secret-flag" data-flag="hasSlackWebhook"></span>
        </label>
        <label>Notify webhook URL <input name="notifyWebhookUrl" type="password" autocomplete="off" placeholder="leave blank to keep" />
          <span class="secret-flag" data-flag="hasNotifyWebhook"></span>
        </label>
        <label>Cursor API key <input name="cursorApiKey" type="password" autocomplete="off" placeholder="leave blank to keep / use env" />
          <span class="secret-flag" data-flag="hasCursorApiKey"></span>
        </label>
        <label>Jev API key <input name="jevApiKey" type="password" autocomplete="off" placeholder="leave blank to keep / use env" />
          <span class="secret-flag" data-flag="hasJevApiKey"></span>
        </label>
        <label>Jev mode
          <select name="jevMode">
            <option value="auto">Auto (AI if keyed)</option>
            <option value="rules">Rules stand-in</option>
          </select>
        </label>
        <label>GitHub webhook secret <input name="githubWebhookSecret" type="password" autocomplete="off" placeholder="leave blank to keep / use env" />
          <span class="secret-flag" data-flag="hasGithubWebhookSecret"></span>
        </label>
      </div>
      <div class="row" style="margin-top:0.5rem">
        <button type="submit" class="primary">Save settings</button>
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

function setMsg(id, text, ok) {
  const el = document.getElementById(id);
  el.textContent = text || "";
  el.className = "msg " + (ok === true ? "ok" : ok === false ? "err" : "");
}

function fillSettings(ws) {
  const form = document.getElementById("settingsForm");
  for (const key of ["name","codingRepoUrl","tracker","trackerLabel","jiraBaseUrl","jiraEmail","jiraJql","notifier","jevMode"]) {
    if (form[key]) form[key].value = ws[key] ?? "";
  }
  for (const flag of form.querySelectorAll("[data-flag]")) {
    const k = flag.getAttribute("data-flag");
    flag.textContent = ws[k] ? "saved" : "not set (env may apply)";
  }
  form.jiraApiToken.value = "";
  form.slackWebhookUrl.value = "";
  form.notifyWebhookUrl.value = "";
  form.cursorApiKey.value = "";
  form.jevApiKey.value = "";
  form.githubWebhookSecret.value = "";
  form.dataset.id = ws.id;
}

function renderStatus(data) {
  const st = data.active.runState;
  const badge = document.getElementById("runState");
  badge.textContent = st;
  badge.className = "state " + st;
  document.getElementById("wsName").textContent = data.workspace.name;
  const p = data.plugs;
  document.getElementById("plugs").innerHTML =
    "<div><strong>workspace</strong> " + p.workspace + " · <strong>jobs</strong> " + data.jobCount + "</div>" +
    "<div><strong>tickets</strong> " + p.tickets + "</div>" +
    "<div><strong>repo</strong> " + (p.codingRepoUrl || "—") + "</div>" +
    "<div><strong>intake</strong> " + p.ticketIntake + "</div>" +
    "<div><strong>coder</strong> " + p.coder + "</div>" +
    "<div><strong>alerts</strong> " + p.alerts + "</div>" +
    "<div><strong>judgment</strong> " + p.judgment + "</div>" +
    "<div><strong>checks</strong> " + p.checks + "</div>";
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
    opt.textContent = w.name + (w.id === data.active.workspaceId ? " (active)" : "");
    if (w.id === (activeId || data.active.workspaceId)) opt.selected = true;
    sel.appendChild(opt);
  }
}

async function refresh() {
  const data = await api("/api/operator/status");
  renderStatus(data);
  await refreshWorkspaces(data.active.workspaceId);
}

document.getElementById("btnStart").onclick = async () => {
  try {
    setMsg("runMsg", "");
    const data = await api("/api/operator/run", { method: "POST", body: JSON.stringify({ action: "start" }) });
    renderStatus(data);
    setMsg("runMsg", "Running — intake and workers accept work.", true);
  } catch (e) { setMsg("runMsg", e.message, false); }
};
document.getElementById("btnPause").onclick = async () => {
  try {
    const data = await api("/api/operator/run", { method: "POST", body: JSON.stringify({ action: "pause" }) });
    renderStatus(data);
    setMsg("runMsg", "Paused — no new work.", true);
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
    setMsg("wsMsg", "Switched. Memory for the previous workspace is unchanged.", true);
  } catch (e) { setMsg("wsMsg", e.message, false); }
};

document.getElementById("btnCreate").onclick = async () => {
  try {
    setMsg("wsMsg", "");
    const name = document.getElementById("newName").value.trim();
    const codingRepoUrl = document.getElementById("newRepo").value.trim();
    await api("/api/operator/workspaces", {
      method: "POST",
      body: JSON.stringify({ name, codingRepoUrl }),
    });
    document.getElementById("newName").value = "";
    document.getElementById("newRepo").value = "";
    await refreshWorkspaces();
    setMsg("wsMsg", "Created. Activate it when ready.", true);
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
      tracker: form.tracker.value,
      trackerLabel: form.trackerLabel.value,
      jiraBaseUrl: form.jiraBaseUrl.value,
      jiraEmail: form.jiraEmail.value,
      jiraJql: form.jiraJql.value,
      notifier: form.notifier.value,
      jevMode: form.jevMode.value,
    };
    if (form.jiraApiToken.value.trim()) body.jiraApiToken = form.jiraApiToken.value.trim();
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

refresh().catch((e) => setMsg("runMsg", e.message, false));
setInterval(() => refresh().catch(() => {}), 15000);
</script>
</body>
</html>
`;
