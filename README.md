# agent-sdlc

This app watches your tickets and asks Cursor Cloud Agents to do the work.

You add a label to a GitHub issue. The app picks it up. A Cloud Agent writes the code and opens a pull request. You get a message when it is ready, or when it needs you.

You manage. The app runs the loop. The coder is Cursor Cloud Agents, not this repo.

## Why this exists

Agents scale with tokens. Your attention does not.

If every agent run still needs you in the loop — reading, judging, deciding, switching — the day becomes a marathon of tiny reviews and your brain fries while your hands do almost nothing. Interactive coding still shines for greenfield and hard exploration. Using that mode for *everything* is the trap.

This app is meant to work more like a small **software factory**: accelerators (intake, Cloud Agents, queue) plus **brakes** (Jev decisions, plan-vs-code, budget, CI/DoD, ask-you only when needed, morning digest). The scarce resource is your attention; the system should spend it on high-value calls, not forty equal “LGTM?” pings.

You own the loop on infrastructure you already trust (GitHub, Cursor). Plugs stay swappable.

## What happens to one ticket

1. A ticket shows up in GitHub Issues (or Jira, if you turn that on).
2. Every 15 minutes, the app looks for new tickets with the `agent` label.
3. It skips a ticket it already started, already finished, or is waiting on you to answer.
4. It checks the money limits. One coding job runs at a time.
5. It reads the ticket. A clear ask means "ask you". Otherwise it may **grill** one product question before coding.
6. If it should code, Cloud Agents open a pull request. Results are routed to you now, held for the morning digest, or kept silent — with a why.
7. The pull request says `Fixes #N`, so GitHub can close the issue when you merge.
8. The app comments on the issue with the pull request link.
9. It reads GitHub checks. If a check fails, the coder tries again (up to 3 times).
10. You get a message: pull request ready, or "I need a decision from you".

On weekdays at 08:00 UTC the app also sends a short morning note: what is ready, what needs you, and what is paused.

## The parts

| Part | What it does | What it uses today |
|---|---|---|
| Tracker | Finds tickets | GitHub Issues. Jira if you set `JIRA_*`. |
| Intake | Sends new tickets to the worker | Runs every 15 minutes |
| Worker | Runs one ticket at a time | Budget, queue, and duplicate checks |
| Jev | Decides: code, ask you, ignore; model/mode; `needs_you` replies; attention / PR / CI | TypeSafe Jev (`JEV_API_KEY` required) |
| Brief chat | Understand open-ended Telegram text/voice after a briefing, then answer or continue a PR | Gemini Flash Lite (`GOOGLE_GENERATIVE_AI_API_KEY`) — **not Jev** |
| Coder | Writes code and opens the pull request | Cursor Cloud Agents (`CURSOR_API_KEY`) |
| CI | Reads check results | GitHub Checks |
| Notifier | Tells you what happened | Your terminal, or a webhook |
| Memory | Remembers each job | A local file, `.data/jobs.json` |

Design tools (Figma, etc.) are **Cloud Agent MCPs**, not part of this app. Put links in the issue body if the coder should use them.

Meetings are turned off for now.

```
GitHub issue (label: agent)
        |
        v
   This app
   budget, queue, "code / ask you / ignore"
        |
        v
   Cursor Cloud Agents
        |
        v
   Pull request + a message to you
```

## What you need

- [Node.js](https://nodejs.org/) and npm
- The [GitHub CLI](https://cli.github.com/), logged in (`gh auth login`)
- A [Cursor API key](https://cursor.com/dashboard) with a little prepaid credit
- A GitHub repo for the tickets and the code (this repo is fine)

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
```

Use `gh auth login` (or `GITHUB_TOKEN`). Install the GitHub webhook on any repo you want watched. The coding repo is taken from each issue/PR — not from env.

5. Check that the app sees your settings (it does not print secrets):

```bash
npx tsx src/show-plugs.ts
```

You want `tracker` to show GitHub label-search and `coder` to show `cursor-cloud-agents`.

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

Terminal 2 — the scheduler (this is what runs the 15-minute check and the morning note):

```bash
npx inngest-cli@latest dev -u http://localhost:3000/api/inngest
```

`INNGEST_DEV=1` is already in `.env.example`. Keep it for local runs.

## Use it

1. Open a GitHub issue in the tracker repo.
2. Write what you want in plain language. The title and body are the task.
3. Add the label `agent`.
4. Wait up to 15 minutes. Or pick it up now:

```bash
npx tsx src/intake.ts
```

5. The command prints the ticket id, title, and link. It skips tickets already in progress or done. The two terminals from the last section must be running.
6. When the pull request is open, you get a message. The issue also gets a comment with the link.
7. A new review comment on that pull request can be picked up on the same 15-minute check. The coder updates the same branch. You get a message when that is done. Comments that are only "LGTM" or "nit:" are ignored.

To change the label name, set `TRACKER_LABEL` in `.env`. The default is `agent`.

### When the app asks you instead of coding

With the default rules Jev (`JEV_MODE=rules`), a **`?` in the ticket text means "ask a human"**. The worker will not start Cloud Agents on that ticket. It stops and reports that it needs a decision from you (`ASK_HUMAN: …`).

**A question mark inside a URL is not an ask-human signal.** Jev strips `http://` and `https://` links before it looks for `?`, so query strings and Figma `node-id` parameters do not trigger "needs you". Only a `?` in the rest of the title or body counts.

Example: a ticket that only links to `https://example.com/path?foo=1&bar=2` is still **ready to code**. A ticket that says `Should the CTA be blue or green?` is **not** — that `?` is outside any URL.

## Messages

By default, messages print in the terminal that runs the app.

To catch them on your machine instead:

1. In `.env`, set:

```bash
NOTIFY_WEBHOOK_URL=http://127.0.0.1:8788/notify
```

2. In a third terminal:

```bash
npx tsx src/notifySink.ts
```

The last message is saved to `.data/last-notify.json`.

Prefer Slack with `SLACK_WEBHOOK_URL` (incoming webhook). `NOTIFY_WEBHOOK_URL` is a generic fallback.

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

- **$5 per day**
- **$100 per month**
- **One coding job at a time.** Extra ready tickets wait in a queue.

If a limit is hit, the job pauses. The app log shows the pause. The morning note lists paused jobs. You do not get a separate ping for the pause. The app does not start another coder run.

These numbers are guards. Spend comes from Cloud Agents billed cost when the usage API reports it.

## Settings

Copy from `.env.example`. Only fill what you use.

| Setting | Required? | What it is |
|---|---|---|
| `INNGEST_DEV=1` | Yes, for local runs | Lets the local scheduler talk to the app |
| `TRACKER_LABEL` | No | Issue label to watch. Default `agent`. Coding repo comes from each issue. |
| `CURSOR_API_KEY` | Yes | Cloud Agents. The app will not code without this. |
| `CODER_STARTING_REF` | No | Git branch the coder starts from. Default is the repo default branch. |
| `GITHUB_TOKEN` | No | Only if `gh auth login` is not set up |
| `SLACK_WEBHOOK_URL` | No | Slack incoming webhook (preferred alerts) |
| `NOTIFY_WEBHOOK_URL` | No | Generic webhook / local notify sink |
| `GITHUB_WEBHOOK_SECRET` | No | Webhook HMAC (needs tunnel/host); 15m poll stays as backup |
| `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN` | No | If all three are set, tickets come from Jira instead of GitHub |
| `JIRA_JQL` | No | Which Jira issues to list |
| `JEV_API_KEY` | Yes | TypeSafe console API key — required for classify + notify (no rules fallback) |
| `CI_MODE=permissive` | No | Default CI mode when workspace has none; prefer workspace `ciMode` |
| `PORT` | No | App port. Default `3000`. |

Do not commit `.env`. It is already in `.gitignore`.

## When something looks stuck

- Run `npx tsx src/show-plugs.ts`. If `coder` says `missing-CURSOR_API_KEY`, the app will exit on start with `CURSOR_API_KEY is required`. Add the key to `.env` and start again.
- The issue needs the `agent` label (or your `TRACKER_LABEL`).
- Both terminals must stay open: the app and the Inngest dev server.
- A ticket already marked running, queued, pull request opened, or needs you will not be picked up again.
- GitHub calls need `gh auth login` (or `GITHUB_TOKEN`).

## More detail

- [UC1 stress notes](docs/STRESS_UC1.md) — Wave Docs (S4) checklist for the developer loop
- [How to run](docs/HOW_TO_RUN.md) — the same loop, in shorter notes
- [MCP and plugs](docs/MCP_AND_PLUGS.md) — how trackers and design links plug in
- [Continuity](docs/CONTINUITY.md) — what is done and what is next
