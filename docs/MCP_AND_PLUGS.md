# MCP and plugs

## Simple idea

The **manager** (this app) speaks **ports**. Vendors plug in behind those ports.

**Cloud Agents** write the code and pull live context (Figma MCP, later more).

```
Ticket (GitHub today; Jira later)
    → Manager (budget, queue, Jev, notify)
    → Cloud Agents  ← Figma MCP get_design_context
    → PR + notify you
```

## Task sources (TrackerPort)

Tickets can come from different tools. The worker only sees a `Ticket` (`id`, `title`, `body`, `repoUrl`, optional design refs).

| Source | Status |
|---|---|
| GitHub Issues (`agent` label; repo from issue) | **Default** — search + webhooks |
| Polling | 15m cron backup (label search across visible repos) |
| GitHub webhooks (`GITHUB_WEBHOOK_SECRET`) | Primary; coding repo from `repository` payload |
| Jira Cloud (`JIRA_BASE_URL` + email + API token) | **Ready** — `repoUrl:` / `repo:` on issue (or `JIRA_DEFAULT_REPO_URL`) |

Worker/coder only see `Ticket.repoUrl`. That value always comes from ticket context (GitHub issue/PR repo, or Jira description markers) — not `TRACKER_REPO*`.

## Design context (no REST)

1. Ticket includes a Figma file/URL.
2. Coding brief includes **Design context (MCP)** + that URL.
3. **Cloud Agents** calls `get_design_context`.

## Binding (this repo)

| Env | Port | Adapter |
|---|---|---|
| `gh` / `GITHUB_TOKEN` | Tracker | GitHub labeled-issue search |
| `GITHUB_WEBHOOK_SECRET` | Intake | Webhooks primary; cron poll backup |
| `CURSOR_API_KEY` | Coder | Cloud Agents (required) |
| `SLACK_WEBHOOK_URL` | Notifier | Slack |
| `NOTIFY_WEBHOOK_URL` | Notifier | generic webhook |
| | Design | brief URL → MCP on coder |
| `JEV_API_KEY` | Jev | real TypeSafe Jev (rules stand-in if unset) |

Issue bodies: `designFileKey:` / `designNodeId:` or a Figma URL.
