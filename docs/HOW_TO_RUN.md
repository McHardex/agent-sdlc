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
| `NOTIFY_WEBHOOK_URL` | Real ping (or `http://127.0.0.1:8788/notify` + notifySink) |
| *(design)* | Figma URL on ticket → Cloud Agents + Figma MCP |
| `JEV_MODE=rules` | Rules stand-in (default if no gateway key) |
| `LOG_LEVEL` | `debug` / `info` / `warn` / `error` (default `info`) |
| `STALE_RUNNING_MS` | Auto-abandon stuck `running` (default 40m) |
| `STALE_QUEUED_MS` | Auto-abandon stuck `queued` (default 24h) |
| `COST_PER_MILLION_INPUT_USD` | Budget estimate from tokens (default 0.5) |
| `COST_PER_MILLION_OUTPUT_USD` | Budget estimate from tokens (default 2.5) |
| `COST_PER_PR_USD` | Flat fallback when usage missing (default 0.1) |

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

## Deferred

- Jira / Linear TrackerPort adapters (same `Ticket` shape)
- Real Jev
- Slack app (webhook is enough)
- GitHub webhooks (polling is enough)
- Meetings (UC2)
