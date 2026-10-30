# How to run — UC1 (developer loop)

## What “done” means for UC1

1. You open a GitHub issue with the **`agent`** label on the sandbox repo.
2. Intake picks it up and the worker opens a PR (with `Fixes #N`).
3. The issue gets a comment with the PR link.
4. You get a notify (local sink or webhook) with the PR URL.
5. Budget / queue / dedupe still protect you; worker logs every outcome.

Meetings (UC2) are **frozen** — ignore meeting commands for now.

## Always need these two

1. App: `npx tsx src/index.ts`
2. Inngest Dev: `npx inngest-cli@latest dev -u http://localhost:3000/api/inngest`

Optional local notify catcher (if `NOTIFY_WEBHOOK_URL` points at it):

```bash
npx tsx src/notifySink.ts
```

## Env (see `.env.example`)

| Var | Role |
|---|---|
| `TRACKER_REPO=housinganywhere/agent-sdlc-sandbox` | GitHub Issues tracker |
| `E2B_API_KEY` | Thin coder sandbox |
| `NOTIFY_WEBHOOK_URL` | Real ping (or `http://127.0.0.1:8788/notify` + notifySink) |
| *(design)* | Figma URL on ticket → Cloud Agents + Figma MCP (no REST) |
| `JEV_MODE=rules` | Keep rules stand-in (default if no gateway key) |

Check active plugs: `npx tsx src/show-plugs.ts`

## Pick up GitHub issues

```bash
npx tsx src/intake.ts
```

Issues need the **`agent`** label. Intake prints ticket id, title, and link.

## Morning digest anytime

```bash
npx tsx src/send-briefing.ts
```

## Deferred (not required for UC1)

- Real Jev / OpenRouter
- Cursor Cloud Agents (org GitHub App)
- Slack app (webhook is enough)
- GitHub webhooks (polling is enough)
- Jira / Sentry / meetings (UC2)
