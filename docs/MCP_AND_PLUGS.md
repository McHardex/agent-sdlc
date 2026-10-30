# MCP and plugs

## Idea

The control plane speaks **ports**, not vendor names. **MCP is how we get context.**

```
Ticket (with Figma URL)
    → Jev
    → CoderPort  ← Cloud Agents + Figma MCP (get_design_context)
    → NotifierPort
```

## Design context (no REST)

1. Ticket includes Figma file/URL.
2. Coding brief includes **Design context (MCP)** + that URL.
3. **Coder** (Cloud Agents) has Figma MCP and calls `get_design_context`.

There is no Figma REST pre-fetch in this control plane.

## Why ports still matter

| Layer | Responsibility |
|---|---|
| **Ports** | Stable interfaces (`CoderPort`, `TrackerPort`, …) |
| **Adapters** | E2B today, Cloud Agents tomorrow — same port |
| **MCP on the coder** | Figma (and later Jira, …) for live context |

## Binding (this repo)

| Env | Port | Adapter |
|---|---|---|
| `TRACKER_REPO` | Tracker | GitHub Issues |
| `NOTIFY_WEBHOOK_URL` | Notifier | webhook |
| *(coder)* | Coder | E2B thin until Cloud Agents can see the sandbox |
| | Design | brief URL only → MCP on coder |

Issue bodies: `designFileKey:` / `designNodeId:` or a Figma URL.
