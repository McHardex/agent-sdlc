# agent-sdlc

A small **software factory** (the manager). It turns tickets into pull requests while protecting your attention.

You manage. This app runs the loop. A **hosted coder** (behind `CoderPort`) writes the code — not this repo.

This is **not** a Telegram hub, a GitHub-only bot, or a Cursor-only product. Those are **adapters** you plug in today. The architecture is **ports** (Tracker, Coder, Notifier, CI, Memory) plus judgment (Jev) and a fixed job loop.

## Why this exists

Agents scale with tokens. Your attention does not.

If every agent run still needs you in the loop — reading, judging, deciding, switching — the day becomes a marathon of tiny reviews. Interactive coding still shines for greenfield and hard exploration. Using that mode for *everything* is the trap.

Accelerators (intake, hosted coder, queue) plus **brakes** (Jev, grill, budget, verify/defense before ready, ask-you only when needed, morning digest). Spend attention on high-value calls, not forty equal “LGTM?” pings.

## Architecture (ports, not vendors)

```
Ingress (webhooks / poll / human replies)
        │
        v
   Manager (this app)
   Jev · job loop · Manager Ask · workers
        │
        ├── TrackerPort  →  adapter (tickets)
        ├── CoderPort    →  adapter (writes code + PR)  ← MCPs live here
        ├── NotifierPort →  adapter (ping you)
        ├── CiPort       →  adapter (read checks)
        └── MemoryPort   →  adapter (job / stack state)
```

Picture it:

- **[docs/architecture-onion.html](docs/architecture-onion.html)** — high-level system diagram + plain-English rings
- **[docs/architecture-detailed.html](docs/architecture-detailed.html)** — full inventory (job loop steps, Jev calls, concurrency, quality, stacks, reviews, notify, modules…)

Open either in a browser (no server). Update both when you add features.

| Port | Role | Wired today | Swap later |
|---|---|---|---|
| TrackerPort | Find work | GitHub Issues (`agent` label) | Jira (see company path below) |
| CoderPort | Code + open PR | Cursor Cloud Agents | Other hosted coder |
| NotifierPort | Tell you | Telegram, Slack incoming webhook, webhook, console | Slack app (channel or DM) |
| CiPort | Observe checks | GitHub Checks | Same shape, other CI |
| MemoryPort | Remember jobs | Local `.data/` | — |
| Jev | Decide | TypeSafe (`JEV_API_KEY`) | — |

**MCPs live on the coder adapter**, not in this app. Enable tools on the hosted agent; put links in the ticket if useful.

### Company later (locked direction — not built yet)

- **Jira without an org API token:** Jira Automation (or similar) on the boards you care about → HTTP POST to **our** intake webhook with a shared secret. Multi-board = rules on those boards, not one mega poll of the company. Personal Atlassian API+JQL remains fine when *you* own the site.
- **Slack you can take to work:** Slack app + OAuth → pick channel or user DM in operator settings. Today’s `SLACK_WEBHOOK_URL` is a quick personal hook, not the long-term model. Needs a **stable host URL**.
- **Next engineering after docs:** host on Oracle Always Free ([docs/HOSTING.md](docs/HOSTING.md)) → Slack OAuth notify → Jira push intake.
- **Quality skills:** Matt Pocock grill / wayfinder / code-review wired into brakes — [docs/MATT_SKILLS.md](docs/MATT_SKILLS.md).

Meetings (UC2) are turned off for now.

## What happens to one ticket

1. A ticket arrives via the tracker adapter (or push webhook).
2. Ingress (webhook and/or poll) sends it to the worker.
3. Skip if already running, done, or waiting on you.
4. Budget + **coder slot** (parallel slots allowed; claims locked).
5. **Jev:** code, ask you, or ignore. May grill, pick plan-vs-implement, single PR vs stack.
6. **CoderPort** opens a PR. Brief includes light/heavy verify rules. PR needs acceptance coverage + filled `## Verification`.
7. **Defense** (Manager Ask) checks PR vs ticket before ready. ~3 CI/DoD/defense fix tries, then `needs_you`.
8. **NotifierPort** routes ready / needs-you / digest / silent with a why.
9. Review comments judged with ticket + PR/diff + commenter — not comment text alone.

On weekdays at 08:00 UTC the app can send a short morning note: ready / needs you / paused.

## The parts (manager + today’s wiring)

| Part | What it does | Today’s adapter |
|---|---|---|
| Tracker | Finds tickets | GitHub Issues (Jira API optional if you own the site) |
| Intake | Sends tickets to the worker | Webhook + 15-minute poll backup |
| Worker | Runs the checklist | Inngest; budget, queue, slot lock |
| Jev | Decides | TypeSafe Jev |
| Manager Ask | Stack plan, brief chat, defense, lessons | Cursor SDK local (tools off) |
| Coder | Writes code + PR | Cursor Cloud Agents |
| CI | Reads checks | GitHub Checks |
| Notifier | Pings you | Telegram / Slack webhook / webhook / terminal |
| Memory | Jobs / stacks | `.data/` |
| Operator UI | Start/pause, stacks, settings | Plane on port 3000 |

```
Ticket (TrackerPort)
        |
        v
   This app — Jev → slot → CoderPort → DoD + defense → NotifierPort
        |
        v
   Pull request + a message to you
```

## What you need (personal proof path)

- [Node.js](https://nodejs.org/) and npm
- The [GitHub CLI](https://cli.github.com/), logged in (`gh auth login`) — for today’s tracker/CI adapters
- A [Cursor API key](https://cursor.com/dashboard) — for today’s coder + Manager Ask
- A TypeSafe **Jev** API key (`JEV_API_KEY`)
- A repo for tickets + code (this repo is fine)

## Set up

1. Clone this repo and open a terminal in the folder.
2. Install the packages:

```bash
npm install
```

3. Copy the example env file:

```bash
cp .env.example .env
```

4. Open `.env` and set at least:

```bash
CURSOR_API_KEY=your-cursor-api-key
JEV_API_KEY=your-typesafe-jev-key
```

Use `gh auth login` (or `GITHUB_TOKEN`). Install the GitHub webhook on repos you want watched. The coding repo is taken from each issue/PR — not from env.

5. Check plugs (does not print secrets):

```bash
npx tsx src/show-plugs.ts
```

You want `tracker` → GitHub label-search and `coder` → `cursor-cloud-agents` when using today’s adapters.

## Run it

Use two terminals. Leave both running.

The app will not start until `CURSOR_API_KEY` is in `.env`. If you see `CURSOR_API_KEY is required`, add the key and start again.

Terminal 1 — the app:

```bash
npx tsx src/index.ts
```

You should see:

```text
SDLC Control Plane running on port 3000
Inngest endpoint active at http://localhost:3000/api/inngest
```

Terminal 2 — the scheduler:

```bash
npx inngest-cli@latest dev -u http://localhost:3000/api/inngest
```

`INNGEST_DEV=1` is already in `.env.example`. Keep it for local runs.

## Use it (GitHub adapter today)

1. Open a GitHub issue. Write the task in plain language.
2. Add the label `agent` (or `TRACKER_LABEL`).
3. Wait for webhook/poll, or run:

```bash
npx tsx src/intake.ts
```

4. When Verification + defense pass, NotifierPort delivers “ready.” Review comments can wake the same coder on the same branch when Jev says the ask is valid.

### When the app asks you instead of coding

**Jev** decides `needs_you`. A `?` inside a URL alone is not an ask. Answer via your notify adapter (Telegram today). Resume continues the same ticket / agent when one exists.

## Messages

Default: terminal. Prefer Telegram or Slack webhook when configured in the operator UI / env.

Local webhook sink:

```bash
NOTIFY_WEBHOOK_URL=http://127.0.0.1:8788/notify
npx tsx src/notifySink.ts
```

Last message: `.data/last-notify.json`.

`SLACK_WEBHOOK_URL` = quick incoming webhook (personal). Full Slack OAuth channel/DM is the company path (needs host).

### Intake: GitHub webhooks (local tunnel)

Set `GITHUB_WEBHOOK_SECRET`, run `npx cloudflared tunnel --url http://localhost:3000`, point the repo webhook at `https://…/api/github/webhook`. Cron still polls every 15m as backup. See `docs/HOW_TO_RUN.md`.

## Other commands

| Command | What it does |
|---|---|
| `npx tsx src/index.ts` | Start the app |
| `npx tsx src/intake.ts` | Look for new tickets right now |
| `npx tsx src/send-briefing.ts` | Send the morning note right now |
| `npx tsx src/show-plugs.ts` | Show which parts are turned on |

## Money limits

- **$5 per day** (default guard)
- **$100 per month** (default guard)
- **Coder slots** configurable (`maxConcurrentCoders`); claims locked.

Hit a cap → pause. Morning note lists paused jobs. Spend from coder billed cost when the adapter reports it.

## Settings

Copy from `.env.example`. Only fill what you use.

| Setting | Required? | What it is |
|---|---|---|
| `INNGEST_DEV=1` | Yes, for local runs | Local scheduler ↔ app |
| `TRACKER_LABEL` | No | Issue label. Default `agent`. |
| `CURSOR_API_KEY` | Yes (today’s coder) | Cloud Agents + Manager Ask |
| `CODER_STARTING_REF` | No | Git ref the coder starts from |
| `GITHUB_TOKEN` | No | If `gh` is not set up |
| `SLACK_WEBHOOK_URL` | No | Quick Slack incoming webhook |
| `NOTIFY_WEBHOOK_URL` | No | Generic webhook / local sink |
| `GITHUB_WEBHOOK_SECRET` | No | Webhook HMAC; poll stays backup |
| `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN` | No | Personal/sandbox Jira poll (you own the site) |
| `JIRA_JQL` | No | Which Jira issues to list |
| `JEV_API_KEY` | Yes | TypeSafe decisions |
| `CI_MODE=permissive` | No | Default when workspace has none |
| `PORT` | No | Default `3000` |

Do not commit `.env`.

## When something looks stuck

- `npx tsx src/show-plugs.ts` — missing Cursor key?
- Issue needs the watch label (GitHub adapter).
- Plane + Inngest both running.
- Ticket already running / queued / pr_opened / needs_you will not re-intake as new.
- Ready ping missing? Verification section + defense logs.

## More detail

- **[Architecture onion](docs/architecture-onion.html)** — high-level system diagram + rings
- **[Detailed architecture](docs/architecture-detailed.html)** — everything we have plugged in today
- [MCP and plugs](docs/MCP_AND_PLUGS.md)
- [How to run](docs/HOW_TO_RUN.md)
- [Continuity](docs/CONTINUITY.md)
- [UC1 stress notes](docs/STRESS_UC1.md)
- [Factory review lessons](docs/factory-review-lessons.md)

### Agent skills (diagram refresh)

- Cursor built-in: `/visualize`
- Repo skill: `archpresent` under `.agents/skills/archpresent`
