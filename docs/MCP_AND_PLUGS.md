# MCP and plugs

## Ports first

The **manager** (this app) speaks **ports**. Vendors plug in as **adapters**. The product is not Telegram, GitHub, or Cursor — those are today’s wiring.

```
Ingress (webhooks / poll / human replies)
    → Manager (budget, queue, Jev, job loop, Manager Ask)
    → TrackerPort / CoderPort / NotifierPort / CiPort / MemoryPort
    → Adapters (swap these)
```

See the system diagram in [architecture-onion.html](architecture-onion.html).

## Jev protects the coder’s time

```
Signal (ticket / review / CI / PR state)
    → Jev (typed: go / wait / ask human / ignore)
    → Manager routes
    → CoderPort (one continuous run when possible)
    → Observe → Jev again …
```

**Jev** = decision PA (cheap). **Coder** = expensive doer (minutes), behind `CoderPort`.  
Pairing rule: **never trade an extra coder round-trip for a Jev call.**

| Layer | What we do |
|---|---|
| Before coding | Jev classify — skip noise / ask human / then one `startTask` |
| Between existing turns | Reviews / soft CI / PR watch — skip noise & paused PRs |
| Human replies (`needs_you`) | Notify adapter NL or buttons → `processHumanReply` → **Jev** `judgeHumanReply` |
| Brief / idle chat | Open-ended NL → **Manager Ask** (`briefChatUnderstand`) — **not Jev** |
| Stacked PRs | Jev `chooseDeliveryShape` → **Manager Ask** planner → one coder layer at a time; promote on CI green |
| Manager Ask | Cursor SDK local `Agent.prompt` (`tools: []`) — structured JSON/text only |

Hard facts stay outside Jev (merged PR, hard-red CI). Soft calls go to Jev.

## Task sources (TrackerPort)

| Source | Status |
|---|---|
| GitHub Issues (`agent` label; repo from issue) | **Default today** — search + webhooks |
| Polling | 15m cron backup |
| GitHub webhooks (`GITHUB_WEBHOOK_SECRET`) | Primary when set |
| Jira Cloud API + JQL | Optional when **you** own the site |
| Company Jira (many boards) | **Planned:** Automation → POST our intake webhook (no org API token). Not built yet. |

## NotifierPort

| Adapter | Status |
|---|---|
| Console / generic webhook | Available |
| Telegram | Available today |
| Slack incoming webhook URL | Quick personal hook |
| Slack app OAuth (channel or DM) | **Planned** after stable host — not built yet |

## CoderPort

| Adapter | Status |
|---|---|
| Cursor Cloud Agents | **Default today** |
| Other hosted coder | Swap later — same port |

**MCPs live on the coder adapter**, configured on that host — not as control-plane fields or brief injection. Ticket text may include links; this app does not parse or special-case them.

## Reviews

Webhook + 15m poll → `processReview`: Jev with ticket/PR/diff/commenter context → coder `followUp` only if actionable **and** PR is watchable.  
`pr_paused` / closed / noise → coder not called.

## Binding (today)

| Env / workspace | Port | Adapter |
|---|---|---|
| `gh` / `GITHUB_TOKEN` | Tracker | GitHub issues |
| `GITHUB_WEBHOOK_SECRET` | Intake | Webhooks + cron backup |
| `CURSOR_API_KEY` | Coder (+ Manager Ask) | Cloud Agents / Ask |
| Telegram / workspace | Notifier | Telegram bot |
| `SLACK_WEBHOOK_URL` | Notifier | Slack incoming webhook |
| `NOTIFY_WEBHOOK_URL` | Notifier | Generic webhook / local sink |
| `JEV_API_KEY` | Jev | TypeSafe decision PA |
| workspace `ciMode` | Ci | GitHub checks (+ Jev on ambiguous) or permissive |
