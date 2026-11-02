# agent-sdlc

A **software factory** control plane. It turns tickets into pull requests and protects your attention.

You manage. This app runs the loop. A **Cloud Agent Coder** (the hosted Cursor Cloud Agent that opens the pull request) writes the code — not this repo.

**Ports, not vendors.** Fixed roles (Tracker, Cloud Agent Coder, Notifier, CI, Memory). GitHub, Telegram, Slack, Jira, Cursor, and Judge plug in as adapters. **Gemini** is used only for optional voice STT on Telegram (`voiceStt.ts`), not as a generic port.

## Why this exists

Agents scale with tokens. Your attention does not.

This app speeds up the busy work (ingest, queue, coding) and slows you down only when a real product call is needed (Judge, skills, quality gate).

The factory can run a few Cloud Agents in parallel up to a slot cap; extra ready tickets wait in the queue.

## Architecture

```mermaid
flowchart LR
  ch["Channels\nGitHub · Jira · Telegram · Slack"] -->|"ingest"| host["Host\nOCI + Cloudflare tunnel"]
  host --> mgr["Manager\nExpress + Inngest"]
  mgr --> judge["Judge"]
  mgr --> mllm["Manager LLM"]
  mgr --> skills["Skills"]
  mgr --> gemini["Gemini STT\nvoice notes"]
  judge --> coder["Cloud Agent Coder"]
  mllm --> coder
  skills --> coder
  coder --> pr(["Pull request"])
  mgr --> you(["You"])
```

*What each box is for (plain words):*

| Part | What it does | You use it to… |
|---|---|---|
| **Channels** | Bring work and answers in/out | Connect GitHub Issues, optional Jira, Telegram/Slack |
| **Ticket Intake** | Pulls new labeled tickets into the worker so coding can start | Accept webhooks, polls, and replies without babysitting |
| **Host** | Keep the app online with HTTPS | Run 24/7 on Oracle; expose `https://agent…` via Cloudflare Tunnel |
| **Manager** | Own the checklist and HTTP API | Run one control plane process (local or OCI) |
| **Inngest** | Schedule workers and crons | Drive ticket/review jobs and backup polls |
| **Judge** | Decide code / ask you / ignore | Avoid waking Cloud Agent Coder for noise |
| **Manager LLM** | Local Cursor calls (tools off) | Plan stacks, run grill/quality-gate text, brief chat — *not* write product code |
| **Skills** | Playbooks that slow foggy or stacked work | **Grill** relentlessly stress-tests a plan or idea. **Wayfinder** maps big foggy work as decision tickets until the way is clear. |
| **Gemini STT** | Turn voice notes into text | Reply by voice on Telegram when a Google key is set |
| **Cloud Agent Coder** | The hosted Cursor Cloud Agent that opens the pull request | Ship code via Cursor Cloud Agents (`CloudAgentCoderPort`, MCPs live here) |
| **NotifierPort** | Ping you with a why | Get ready / needs-you / digest on Telegram or Slack |
| **CiPort** | Read check results | Know if CI failed without owning runners |
| **MemoryPort** | Save job and stack state | Survive restarts under `.data/` |

Detailed code path:

```mermaid
flowchart LR
  intake["Ticket Intake"] --> worker["Inngest worker"]
  worker --> judge["Judge"]
  judge --> skills["grill / wayfinder"]
  skills --> seat["Cloud Agent seat + budget"]
  seat --> coder["Cloud Agent Coder"]
  coder --> prePr["Heavy: pre-PR Matt Spec+Standards loop"]
  prePr --> quality["PR Readiness Check · Manager LLM quality gate · CiPort"]
  quality -->|"fix"| coder
  quality -->|"ok"| notify["NotifierPort"]
```

Clickable tours: [architecture-onion.html](docs/architecture-onion.html) · [architecture-detailed.html](docs/architecture-detailed.html)

## One ticket

1. **Ticket Intake** — pulls new labeled tickets into the worker so coding can start (label, webhook, or poll).  
2. **Judge** — code, ask you, or noise; may open **Grill** (stress-test the plan) or **Wayfinder** (decision map until the way is clear).  
3. **Code path** — **Cloud Agent seat** (limited seats for Cloud Agents, like chairs at a table) → **Cloud Agent Coder** (hosted Cursor Cloud Agent) writes code → **pre-PR Matt review** (heavy only: required phase in the coding brief — implement → checks → `matt-pocock-code-review` Spec+Standards with playbook embedded → fix loop → Verification → **open PR last**; `runJob` logs `prePrMattRequired`; **no Manager LLM**). Light/docs tickets and Judge **P2** priority skip that phase ([MATT_SKILLS.md](docs/MATT_SKILLS.md)).  
4. **Quality** — **PR Readiness Check** (real URL, acceptance criteria, and Verification in the body) + **post-PR Manager LLM quality gate** (same Matt Spec+Standards axes, fresh eyes; unchanged and separate) + CI; a few retries, then `needs_you`. After a PR exists, automated coder follow-ups (quality gate, review webhooks, brief continue) share **3 per PR URL** (`postPrAutomatedCap.ts` — see [MATT_SKILLS.md](docs/MATT_SKILLS.md)); pre-PR work and human **steer** are uncapped.  
5. **Notify** — ready / needs-you / digest.

## What is wired today

| Area | Pieces |
|---|---|
| **Ticket Intake / HTTP** | `/api/github/webhook`, `/api/inngest`, Operator UI `/`, workspace APIs |
| **Workers** | ticket worker, review worker, Ticket Intake poll `*/15`, morning briefing weekdays 08:00 UTC, skills-update cron ~monthly |
| **Trackers** | GitHub Issues (`agent` label) in **one repo** — workspace `codingRepoUrl` or env `TRACKER_DEFAULT_REPO_URL`; Jira Cloud API optional |
| **Notify** | Telegram bot + inbox; Slack incoming webhook; console / generic webhook |
| **Judgment** | TypeSafe Judge (`JUDGE_API_KEY`) — required |
| **Local LLM** | Manager LLM = Cursor SDK (`managerLlm.ts`); Voice STT = Gemini AI Studio today (`voiceStt.ts`) |
| **Skills** | Grill (relentless plan/idea interview), Wayfinder (decision map until the way is clear), matt-pocock-code-review (two layers: pre-PR in-agent + post-PR Manager); improve-codebase-architecture installed, not in the job loop yet |
| **Ticket Intake** | Pulls new labeled tickets into the worker so coding can start (`ticketIntake.ts`, webhooks + 15m poll) |
| **Cloud Agent Coder** | The hosted Cursor Cloud Agent that opens the pull request (`cloudAgentCoder.ts`, `resolveCloudAgentCoder.ts`) |
| **Cloud Agent seat** | Limited seats for Cloud Agents running at once, like chairs at a table (`cloudAgentSeatLock.ts`, `maxCloudAgentSeats`) |
| **Stacked PRs** | Breaks one ticket into ordered pull requests that land in sequence (`stackedPrs.ts`, promote on CI green) |
| **PR Readiness Check** | Checks that the PR is ready to call done — real URL, acceptance criteria, and Verification in the body (`prReadinessCheck.ts`) |
| **Quality** | Two Matt review layers — pre-PR in-agent required phase for heavy (`formatVerifyBrief` / `requiresPrePrMattReview` in `verifyContract.ts`; `runJob` appends + logs; no Manager); post-PR Manager quality gate (`qualityGate.ts`, unchanged) + verify bands, PR Readiness Check, attention router, budget, cloud-agent-seat lock, independence, stale-job cleanup, stacked-PR promote |
| **Host** | OCI Always Free + Cloudflare Tunnel — [HOSTING.md](docs/HOSTING.md) |

**Later (needs stable HTTPS):** Slack OAuth notify; Jira Automation → our Ticket Intake webhook.  
**Frozen:** UC2 meeting → ticket mining only (`meetingIntake.ts` — not wired into the `*/15` cron). **Ticket Intake** (webhooks + 15m poll) still runs for UC1.

## Quick start (local)

```bash
npm install
cp .env.example .env   # CLOUD_AGENT_CODER_API_KEY + JUDGE_API_KEY + GITHUB_TOKEN (or `gh auth login`)
npx tsx src/index.ts
# other terminal:
npx inngest-cli@latest dev -u http://localhost:3000/api/inngest
```

Label a GitHub issue `agent`. Set Telegram in env/UI to get pings.

| Command | What it is for |
|---|---|
| `npx tsx src/index.ts` | Start the control plane |
| `npx tsx src/ticketIntake.ts` | Pull tickets once now |
| `npx tsx src/show-plugs.ts` | See which adapters are on |
| `npx tsx src/send-briefing.ts` | Send the morning note now |

## Env essentials

| Var | Need | Plain meaning |
|---|---|---|
| `CLOUD_AGENT_CODER_API_KEY` | Yes | Cloud Agent Coder + Manager LLM (today: Cursor; shared) |
| `GITHUB_TOKEN` | Yes (GitHub tracker) | GitHub Issues tracker PAT (or `gh auth login`) |
| `JUDGE_API_KEY` | Yes | Judge (today: TypeSafe Judge) |
| `INNGEST_DEV=1` | Local only | Talk to Inngest Dev |
| `TRACKER` + `TRACKER_*` | TrackerPort | Tickets (today: GitHub or Jira) |
| `TICKET_INTAKE_WEBHOOK_SECRET` | Webhooks | Ticket Intake HMAC (today: GitHub) |
| `NOTIFIER` + `NOTIFIER_*` | NotifierPort | How we ping you |
| `VOICE_STT_API_KEY` | Optional | Voice STT for Telegram notes (today: Gemini AI Studio) |

Full list: `.env.example`. Do not commit `.env`. Budget defaults: **$5/day**, **$100/month**.

## More

[MCP and plugs](docs/MCP_AND_PLUGS.md) · [Matt skills](docs/MATT_SKILLS.md) · [How to run](docs/HOW_TO_RUN.md) · [Hosting](docs/HOSTING.md) · [Continuity](docs/CONTINUITY.md)
