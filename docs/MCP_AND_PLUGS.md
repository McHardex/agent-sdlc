# MCP and plugs

## Ports first

The **manager** (this app) speaks **ports**. Vendors plug in as **adapters**. The product is not Telegram, GitHub, or Cursor — those are today’s wiring.

Conceptually those pieces group as **ARMS** (Applications · Routines · Memory · Skills) — how we arm AI without renaming the factory. Ports = Applications + Memory contracts; Inngest workers = Routines; Matt playbooks = Skills. The maps are [architecture-onion.html](architecture-onion.html) and [architecture-detailed.html](architecture-detailed.html).

```
Ingress (webhooks / poll / human replies)
    → Manager (budget, queue, Judge, job loop, Manager LLM)
    → TrackerPort / CloudAgentCoderPort / NotifierPort / CiPort / MemoryPort
    → Adapters (swap these)
```

See the system diagram in [architecture-onion.html](architecture-onion.html).

## Judge protects Cloud Agent Coder’s time

```
Signal (ticket / review / CI / PR state)
    → Judge (typed: go / wait / ask human / ignore)
    → Manager routes
    → Cloud Agent Coder / CloudAgentCoderPort (one continuous run when possible)
    → Observe → Judge again …
```

**Judge** = decision PA (cheap). **Cloud Agent Coder** = the hosted Cursor Cloud Agent that opens the pull request (expensive doer, minutes), behind `CloudAgentCoderPort`.  
Pairing rule: **never trade an extra Cloud Agent Coder round-trip for a Judge call.**

| Layer | What we do |
|---|---|
| Before coding | Judge classify — skip noise / ask human / then one `startTask` |
| Between existing turns | Reviews / soft CI / PR watch — skip noise & paused PRs |
| Human replies (`needs_you`) | Notify adapter NL or buttons → `processHumanReply` → **Judge** `judgeHumanReply` |
| Brief / idle chat | Open-ended NL → **Manager LLM** (`briefChatUnderstand`) — **not Judge** |
| Stacked PRs | Judge `chooseDeliveryShape` → **Manager LLM** planner → one Cloud Agent Coder layer at a time; promote on CI green |
| Pre-PR Matt (heavy) | `runJob` appends `formatVerifyBrief` → Cloud Agent runs `matt-pocock-code-review` Spec+Standards on its own diff (playbook in brief; open PR last). **No Manager LLM.** Light band and Judge **P2** skip. |
| Post-PR quality gate | **Manager LLM** + Matt playbook after PR opens (`qualityGate.ts`) — unchanged second layer |
| Manager LLM | Cursor SDK local `Agent.prompt` (`tools: []`) — structured JSON/text only (plans, grill, post-PR quality gate, brief chat — **not** pre-PR Matt) |

Hard facts stay outside Judge (merged PR, hard-red CI). Soft calls go to Judge.

## Task sources (TrackerPort)

| Source | Status |
|---|---|
| GitHub Issues (`agent` label) | **Default today** — operator-selected `owner/repo` allowlist (Operator checkboxes) via `GITHUB_TOKEN`. Ticket id = `owner/repo#N`; Cloud Agents use that issue’s repo. |
| On-demand + 4h safety | Operator **Run intake** / notifier `run_intake` / CLI; 4h cron catch-up |
| Open-PR watch | Every 5m (ETag-friendly) while watchable PRs exist |
| Jira Cloud API + JQL | Optional when **you** own the site |
| Company Jira (many boards) | **Planned:** Automation → POST our Ticket Intake webhook (no org API token). Not built yet. |

## NotifierPort

| Adapter | Status |
|---|---|
| Console / generic webhook | Available |
| Telegram | Available today |
| Slack incoming webhook URL | Quick personal hook |
| Slack app OAuth (channel or DM) | **Planned** after stable host — not built yet |

## Cloud Agent Coder (`CloudAgentCoderPort`)

**Cloud Agent Coder** is the hosted Cursor Cloud Agent that opens the pull request.

| Adapter | Status |
|---|---|
| Cursor Cloud Agents | **Default today** (`cloudAgentCoder.ts`, `resolveCloudAgentCoder.ts`) |
| Other hosted coder | Swap later — same `CloudAgentCoderPort` |

**Pre-PR Matt (in-agent):** for heavy verify band, `runJob` appends `formatVerifyBrief` from `verifyContract.ts` (required phase + playbook excerpt) and logs `prePrMattRequired` before `startTask`. The Cloud Agent runs `matt-pocock-code-review` Spec+Standards on its own diff, fixes until clean, then opens the PR last. Light band and Judge **P2** skip. There is **no** Manager harness call on this path — post-PR `qualityGate.ts` stays separate. See [MATT_SKILLS.md](./MATT_SKILLS.md).

**MCPs live on the Cloud Agent Coder adapter**, configured on that host — not as control-plane fields or brief injection. Ticket text may include links; this app does not parse or special-case them.

## Reviews

5m open-PR poll → `processReview`: Judge with ticket/PR/diff/commenter context → Cloud Agent Coder `followUp` only if actionable **and** PR is watchable.  
`pr_paused` / closed / noise → Cloud Agent Coder not called.

## Binding (today)

| Env / workspace | Port | Adapter today (swappable) |
|---|---|---|
| `GITHUB_TOKEN` | TrackerPort (GitHub Issues) | Machine-level GitHub PAT for issue fetch (or `gh auth login`) |
| `TRACKER` + `TRACKER_*` + workspace tracker settings | TrackerPort | Kind / label / Jira site; Jira API token on workspace |
| `CLOUD_AGENT_CODER_API_KEY` | CloudAgentCoderPort + Manager LLM | Cursor Cloud Agents / Ask (shared key) |
| `NOTIFIER` + `NOTIFIER_*` | NotifierPort | Telegram / Slack / webhook / console |
| `JUDGE_API_KEY` | JudgePort | TypeSafe Judge |
| `VOICE_STT_API_KEY` | Voice STT (inbox notes) | Today: Google Gemini AI Studio |
| workspace `ciMode` | CiPort | GitHub checks (+ Judge on ambiguous) or permissive |
