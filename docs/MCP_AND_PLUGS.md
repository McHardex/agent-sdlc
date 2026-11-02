# MCP and plugs

## Architecture: Jev protects the coder’s time

```
Signal (ticket / review / CI / PR state)
    → Jev (typed: go / wait / ask human / ignore)
    → Manager routes
    → Cloud Agents (one continuous run when possible)
    → Observe → Jev again …
```

**Jev** = decision PA (cheap, ~ms). **Coder** = expensive doer (minutes).  
Pairing rule: **never trade an extra Cloud Agent round-trip for a Jev call.**  
Jev cuts *wasted* coder turns; it does not chop one job into many tiny agent runs.

| Layer | What we do |
|---|---|
| Before coding | Jev classify — skip noise / ask human / then one `startTask` |
| Between existing turns | Reviews / soft CI / PR watch — skip noise & paused PRs |
| Human replies (`needs_you`) | Telegram/Slack NL or buttons → `processHumanReply` → **Jev** `judgeHumanReply` → resume / dismiss / ask again |
| Brief / idle chat | Open-ended NL or voice → **Gemini understand first** (`briefChatUnderstand`) → answer / `continue_pr` / clarify / status. **Not Jev** — asks are dynamic, not a fixed choice menu |
| Stacked PRs | Jev `chooseDeliveryShape` → **Manager Ask** (Cursor SDK local, tools off) → `stacks/*.json` → one Cloud Agent layer at a time; promote on CI green. Same Cursor API key as coder. No Gemini / no heuristic — Ask down ⇒ wait/retry. |
| Manager Ask | Cursor SDK local `Agent.prompt` + cheap model (`tools: []`) — brief understand/answers + stack plan. Warmed on plane boot. Same vendor as coder. |
| Inside one Cloud Agent run | Not owned here yet (needs Cursor/runtime hooks) |

Hard facts stay outside Jev (merged PR, hard-red CI). Soft ticket/CI/PR calls go to Jev. Free-form briefing follow-up is a separate cheap-LLM path.

## Ports

The **manager** speaks **ports**. Vendors plug in behind those ports.

```
Ticket (GitHub / Jira)
    → Manager (budget, queue, Jev, notify)
    → Cloud Agents  ← whatever MCPs are enabled on the agent (Figma, etc.)
    → PR + notify you
```

## Task sources (TrackerPort)

| Source | Status |
|---|---|
| GitHub Issues (`agent` label; repo from issue) | **Default** — search + webhooks |
| Polling | 15m cron backup |
| GitHub webhooks (`GITHUB_WEBHOOK_SECRET`) | Primary when set |
| Jira Cloud | Ready — `repoUrl:` on issue or workspace coding repo |

## External tools (not ports)

Figma and similar tools are **coder MCPs**, configured in Cursor — not control-plane fields or brief injection. Ticket text may include links; this app does not parse or special-case them.

## Reviews

Webhook + 15m poll → `processReview`: Jev classify → coder `followUp` only if actionable **and** PR is watchable (`pr_opened`).  
`pr_paused` / closed / noise → coder not called.

## Binding

| Env / workspace | Port | Adapter |
|---|---|---|
| `gh` / `GITHUB_TOKEN` | Tracker | GitHub issues |
| `GITHUB_WEBHOOK_SECRET` | Intake | Webhooks + cron backup |
| `CURSOR_API_KEY` | Coder | Cloud Agents (required) |
| `TELEGRAM_*` / workspace | Notifier | Telegram bot (operator choice) |
| `SLACK_WEBHOOK_URL` | Notifier | Slack incoming webhook (operator choice) |
| `NOTIFY_WEBHOOK_URL` | Notifier | Generic webhook / local sink |
| `JEV_API_KEY` | Jev | **Required** decision PA |
| workspace `ciMode` | Ci | GitHub checks (+ Jev on ambiguous) or permissive |
