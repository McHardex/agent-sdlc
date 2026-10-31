# How to run — UC1 (developer loop)

## What “done” means for UC1

1. You open a GitHub issue with the **`agent`** label on the personal sandbox.
2. Intake picks it up and the worker opens a PR via **Cloud Agents** (with `Fixes #N`).
3. The issue gets a comment with the PR link.
4. You get a notify (local sink or webhook) with the PR URL.
5. Budget / queue / dedupe still protect you; worker logs every outcome.

Meetings (UC2) are **frozen**.

## Always need these two

1. App: `npx tsx src/index.ts`
2. Inngest Dev: `npx inngest-cli@latest dev -u http://localhost:3000/api/inngest`

If `NOTIFY_WEBHOOK_URL=http://127.0.0.1:8788/notify`, also run the local catcher (otherwise the webhook is down — the worker still prints the PR link to the console and comments on the issue):

```bash
npx tsx src/notifySink.ts
```

## Env (see `.env.example`)

| Var | Role |
|---|---|
| `TRACKER_REPO=McHardex/agent-sdlc` | GitHub Issues tracker |
| `JIRA_BASE_URL` + `JIRA_EMAIL` + `JIRA_API_TOKEN` | Optional Jira tracker (overrides GitHub when set) |
| `JIRA_JQL` | Optional Jira query (default: your open assigned issues) |
| `CURSOR_API_KEY` | Cloud Agents coder — **required** (keep a little prepaid credit for API) |
| `CODER_STARTING_REF` | Optional base branch (unset: repo default, else `main`) |
| `SLACK_WEBHOOK_URL` | Slack incoming webhook (preferred alerts) |
| `NOTIFY_WEBHOOK_URL` | Generic ping (or `http://127.0.0.1:8788/notify` + notifySink) |
| `GITHUB_WEBHOOK_SECRET` | GitHub webhook HMAC — turns off 15m ticket/review polling |
| *(design)* | Figma URL on ticket → Cloud Agents + Figma MCP |
| `JEV_MODE=rules` | Rules stand-in (default if `JEV_API_KEY` is unset) |
| `JEV_API_KEY` | Jev AI decider (Vercel AI Gateway credential for Jev) |
| `LOG_LEVEL` | `debug` / `info` / `warn` / `error` (default `info`) |
| `STALE_RUNNING_MS` | Auto-abandon stuck `running` (default 40m) |
| `STALE_QUEUED_MS` | Auto-abandon stuck `queued` (default 24h) |
| `COST_PER_MILLION_*` | Backup token rates if billed cost is not ready yet |

Check active plugs: `npx tsx src/show-plugs.ts`

## Pick up tickets

```bash
npx tsx src/intake.ts
```

Issues need the **`agent`** label. Intake prints ticket id, title, and link.

## Morning digest anytime

```bash
npx tsx src/send-briefing.ts
```

## GitHub webhooks (preferred over polling)

1. Expose the control plane (deploy or a tunnel to port 3000).
2. Set `GITHUB_WEBHOOK_SECRET` in `.env`.
3. In the GitHub repo → Settings → Webhooks → Add webhook:
   - Payload URL: `https://<your-host>/api/github/webhook`
   - Content type: `application/json`
   - Secret: same as `GITHUB_WEBHOOK_SECRET`
   - Events: **Issues**, **Issue comments**, **Pull request reviews**, **Pull request review comments**
4. Restart `npx tsx src/index.ts`. Cron still clears stuck jobs but stops polling tickets/reviews.

Manual intake (`npx tsx src/intake.ts`) still works anytime.

## Deferred

- Jira live smoke (adapter ready)
- Real Jev (`JEV_API_KEY`)
- Meetings (UC2)

