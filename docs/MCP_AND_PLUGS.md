# MCP and plugs

## Simple idea

The **manager** (this app) speaks **ports**. Vendors plug in behind those ports.

**Cloud Agents** write the code and pull live context (Figma MCP, later more).

```
Ticket (GitHub today; Jira / Linear later)
    → Manager (budget, queue, Jev, notify)
    → Cloud Agents  ← Figma MCP get_design_context
    → PR + notify you
```

## Task sources (TrackerPort)

Tickets can come from different tools. The worker only sees a `Ticket` (`id`, `title`, `body`, `repoUrl`, optional design refs).

| Source | Status |
|---|---|
| GitHub Issues (`TRACKER_REPO` + `agent` label) | **Default** |
| Jira Cloud (`JIRA_BASE_URL` + email + API token) | **Ready** — wins over GitHub when set |
| Linear / others | Later — same `TrackerPort` shape |

Coding repo for Jira tickets: `TRACKER_REPO_URL` or `JIRA_DEFAULT_REPO_URL`. Worker still only sees `Ticket`.

## Design context (no REST)

1. Ticket includes a Figma file/URL.
2. Coding brief includes **Design context (MCP)** + that URL.
3. **Cloud Agents** calls `get_design_context`.

## Binding (this repo)

| Env | Port | Adapter |
|---|---|---|
| `TRACKER_REPO` | Tracker | GitHub Issues |
| `CURSOR_API_KEY` | Coder | Cloud Agents (E2B only if unset — deprecated) |
| `NOTIFY_WEBHOOK_URL` | Notifier | webhook |
| | Design | brief URL → MCP on coder |
| | Jev | rules stand-in (AI later) |

Issue bodies: `designFileKey:` / `designNodeId:` or a Figma URL.
