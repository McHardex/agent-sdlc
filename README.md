# agent-sdlc

This app watches your tickets and asks Cursor Cloud Agents to do the work.

You add a label to a GitHub issue. The app picks it up. A Cloud Agent writes the code and opens a pull request. You get a message when it is ready, or when it needs you.

You manage. The app runs the loop. The coder is Cursor Cloud Agents, not this repo.

## Why this exists

Agents scale with tokens. Your attention does not.

If every agent run still needs you in the loop — reading, judging, deciding, switching — the day becomes a marathon of tiny reviews and your brain fries while your hands do almost nothing. Interactive coding still shines for greenfield and hard exploration. Using that mode for *everything* is the trap.

This app is meant to work more like a small **software factory**: accelerators (intake, Cloud Agents, queue) plus **brakes** (Jev decisions, ticket grill, plan-vs-code, budget, CI/DoD, ask-you only when needed, morning digest). The scarce resource is your attention; the system should spend it on high-value calls, not forty equal “LGTM?” pings.

You own the loop on infrastructure you already trust (GitHub, Cursor). Plugs stay swappable.

## What happens to one ticket

1. A ticket shows up in GitHub Issues (or Jira, if you turn that on).
2. Every 15 minutes, the app looks for new tickets with the `agent` label (webhooks are faster when configured).
3. It skips a ticket it already started, already finished, or is waiting on you to answer.
4. It checks the money limits. **One coding job runs at a time**; extras wait in a serial queue.
5. Jev classifies the ticket. A clear ask means "ask you". Otherwise it may **grill** one material product question before spending a Cloud Agent.
6. If it should code, Cloud Agents open a pull request. Attention routing sends the result to you **now**, holds it for the morning **digest**, or keeps it **silent** — and logs **why**.
7. The pull request says `Fixes #N`, so GitHub can close the issue when you merge.
8. The app comments on the issue with the pull request link.
9. It reads GitHub checks. If a check fails, the coder tries again (up to 3 times).
10. You get a message: pull request ready, or "I need a decision from you" (often on Telegram, with reply buttons when options are clear).

On weekdays at 08:00 UTC the app also sends a short morning note: what is ready, what needs you, and what is paused. Digest-routed items keep their why in that briefing.

## The parts

| Part | What it does | What it uses today |
|---|---|---|
| Tracker | Finds tickets | GitHub Issues. Jira if you set `JIRA_*`. |
| Intake | Sends new tickets to the worker | GitHub webhooks when set; 15m poll backup |
| Operator GUI | Start / Pause / Stop and profiles | `http://localhost:3000/` |
| Worker | Runs one ticket at a time | Budget, serial queue, and duplicate checks |
| Jev | Classify, grill, attention route, `needs_you` / PR / CI replies | TypeSafe Jev (`JEV_API_KEY` **required**) |
| Brief chat | Open-ended Telegram text/voice after a briefing → answer or continue a PR | Gemini Flash Lite (`GOOGLE_GENERATIVE_AI_API_KEY`) — **not Jev** |
| Coder | Writes code and opens the pull request | Cursor Cloud Agents (`CURSOR_API_KEY`) |
| CI | Reads check results | GitHub Checks |
| Notifier | Tells you what happened | Telegram, Slack, webhook, or console (your choice) |
| Memory | Remembers each job | Per-profile files under `.data/workspaces/` |

Design tools (Figma, etc.) are **Cloud Agent MCPs**, not control-plane fields. Put links in the issue body if the coder should use them — this app does not parse or special-case them.

There is no E2B sandbox coder. Meetings (UC2) are turned off for now.

```
GitHub issue (label: agent)
        |
        v
   Operator Start + this app
   budget, queue, grill, "code / ask you / ignore"
        |
        v
   Cursor Cloud Agents
        |
        v
   Pull request + attention route (now / digest / silent + why)
```

## What you need

- [Node.js](https://nodejs.org/) and npm
- The [GitHub CLI](https://cli.github.com/), logged in (`gh auth login`)
- A [Cursor API key](https://cursor.com/dashboard) with a little prepaid credit
- A [TypeSafe Jev](https://console.typesafe.ai) API key (`JEV_API_KEY`) — no rules fallback
- A GitHub repo for the tickets and the code (this repo is fine)
- Optional but recommended for day-to-day: a Telegram bot (`TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`) so you can answer grill / needs_you from your phone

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
JEV_API_KEY=apikey_…
```

Use `gh auth login` (or `GITHUB_TOKEN`). Install the GitHub webhook on any repo you want watched. The coding repo is taken from each issue/PR — not from env.

For Telegram alerts and inbound replies, set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` (message your bot, then run `npx tsx src/telegramChatId.ts`). You can also pick the notifier per profile in the operator GUI.

5. Check that the app sees your settings (it does not print secrets):

```bash
npx tsx src/show-plugs.ts
```

You want `tracker` to show GitHub label-search and `coder` to show `cursor-cloud-agents`.

## Run it

Use two terminals. Leave both running.

The app needs `CURSOR_API_KEY` and `JEV_API_KEY` in `.env` (or the active workspace). Start in the GUI will refuse without Jev.

Terminal 1 — the app:

```bash
npx tsx src/index.ts
```

You should see structured boot logs like:

```text
Control plane is up    port=3000 operator=http://localhost:3000/ …
Connected pieces       …
```

Open **http://localhost:3000/** for the operator GUI.

Terminal 2 — the scheduler (15-minute intake/review check and the morning note):

```bash
npx inngest-cli@latest dev -u http://localhost:3000/api/inngest
```

`INNGEST_DEV=1` is already in `.env.example`. Keep it for local runs.

## Operator GUI (Start / Pause / Stop)

1. With the app up, open **http://localhost:3000/**.
2. Confirm **Right now** (repo, tickets, coder, alerts).
3. Hit **Start** so intake and workers accept tickets and review follow-ups.
4. **Pause** or **Stop** when you do not want new work. In-flight jobs can still finish; new tickets and reviews are skipped.
5. Optional: add another profile and **Use this profile** (auto-stops first). Each profile keeps its own job history under `.data/workspaces/`.

Details: [How I use this](docs/USAGE.md).

## Use it

1. Make sure the operator is **running** (GUI Start).
2. Open a GitHub issue in the tracker repo.
3. Write what you want in plain language. The title and body are the task.
4. Add the label `agent`.
5. Wait up to 15 minutes. Or pick it up now:

```bash
npx tsx src/intake.ts
```

6. The command prints the ticket id, title, and link. It skips tickets already in progress or done. The two terminals from the last section must be running.
7. Before coding, Jev may send a **grill** (`## Grill`) — one product question. Reply in Telegram (or tap a button when options are clear). Your answer is stored as `## Human answer`; the grill is skipped on resume.
8. When the pull request is open, attention routing decides **now** / **digest** / **silent** and logs why. The issue also gets a comment with the PR link.
9. A new review comment on that pull request can be picked up on the same 15-minute check. The coder updates the same branch when the comment is actionable.

To change the label name, set `TRACKER_LABEL` in `.env`. The default is `agent`.

### When the app asks you instead of coding

A **`?` in the ticket text means "ask a human"**. The worker will not start Cloud Agents on that ticket. It stops and reports that it needs a decision from you.

**A question mark inside a URL is not an ask-human signal.** Links are stripped before looking for `?`, so query strings do not trigger "needs you". Only a `?` in the rest of the title or body counts.

Example: a ticket that only links to `https://example.com/path?foo=1&bar=2` is still **ready to code**. A ticket that says `Should the CTA be blue or green?` is **not** — that `?` is outside any URL.

## Messages

Notifier is your choice: **Telegram**, Slack, a generic webhook, or the app console. Set it in `.env` or per profile in the GUI. **Send test notification** in the UI proves the channel.

### Telegram (recommended for inbound)

With `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` (and alerts = telegram):

- Needs-a-decision and grill pings include ticket context.
- Tap reply buttons when options are clear (plus Skip), or type a free-text answer.
- While a job is **running**, your Telegram messages can steer the same Cloud Agent.
- After a morning briefing (or when idle), free-text / voice is understood first by Gemini brief chat (`GOOGLE_GENERATIVE_AI_API_KEY`) — **not Jev** — then the manager answers, continues a PR, or asks which item.

The app long-polls Telegram on localhost — no public URL required for inbound replies.

### Webhook / console

By default (no Telegram/Slack), messages print in the terminal that runs the app.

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

Slack uses `SLACK_WEBHOOK_URL` if you prefer that channel; inbound Slack replies are not the day-to-day path yet (Telegram is).

### Intake: GitHub webhooks (local tunnel)

Set `GITHUB_WEBHOOK_SECRET`, run `npx cloudflared tunnel --url http://localhost:3000`, point the repo webhook at `https://…/api/github/webhook`. Cron still polls every 15m as backup. See `docs/HOW_TO_RUN.md`.

## Other commands

| Command | What it does |
|---|---|
| `npx tsx src/index.ts` | Start the app (+ operator at `/`) |
| `npx tsx src/intake.ts` | Look for new tickets right now |
| `npx tsx src/send-briefing.ts` | Send the morning note right now |
| `npx tsx src/show-plugs.ts` | Show which parts are turned on |
| `npx tsx src/telegramChatId.ts` | Print your Telegram chat id after you message the bot |

## Money limits

- **$5 per day** (override with `DAILY_CAP_USD` for stress waves — see [STRESS_UC1](docs/STRESS_UC1.md))
- **$100 per month**
- **One coding job at a time.** Extra ready tickets wait in a serial queue.

If a limit is hit, the job pauses. The app log shows the pause. The morning note lists paused jobs. Attention usually stays **silent** for the pause ping itself. The app does not start another coder run.

These numbers are guards. Spend comes from Cloud Agents billed cost when the usage API reports it.

## Settings

Copy from `.env.example`. Only fill what you use. Workspace/profile settings in the GUI can override these.

| Setting | Required? | What it is |
|---|---|---|
| `INNGEST_DEV=1` | Yes, for local runs | Lets the local scheduler talk to the app |
| `TRACKER_LABEL` | No | Issue label to watch. Default `agent`. Coding repo comes from each issue. |
| `CURSOR_API_KEY` | Yes | Cloud Agents. The only coder plug. |
| `JEV_API_KEY` | Yes | TypeSafe console API key — classify, grill, notify (no rules fallback) |
| `GOOGLE_GENERATIVE_AI_API_KEY` | No | Gemini brief chat + voice after a briefing (not Jev) |
| `CODER_STARTING_REF` | No | Git branch the coder starts from. Default is the repo default branch. |
| `GITHUB_TOKEN` | No | Only if `gh auth login` is not set up |
| `TELEGRAM_BOT_TOKEN` | No | Telegram bot token (alerts + inbound replies) |
| `TELEGRAM_CHAT_ID` | No | Your chat id (`npx tsx src/telegramChatId.ts`) |
| `SLACK_WEBHOOK_URL` | No | Slack incoming webhook (outbound alerts) |
| `NOTIFY_WEBHOOK_URL` | No | Generic webhook / local notify sink |
| `GITHUB_WEBHOOK_SECRET` | No | Webhook HMAC (needs tunnel/host); 15m poll stays as backup |
| `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN` | No | If all three are set, tickets come from Jira instead of GitHub |
| `JIRA_JQL` | No | Which Jira issues to list |
| `DAILY_CAP_USD` | No | Override daily budget (default `5`) |
| `CI_MODE=permissive` | No | Default CI mode when workspace has none; prefer workspace `ciMode` |
| `PORT` | No | App port. Default `3000`. |

Do not commit `.env`. It is already in `.gitignore`.

## When something looks stuck

- Run `npx tsx src/show-plugs.ts`. If `coder` says `missing-CURSOR_API_KEY`, add the key to `.env` and start again.
- Confirm `JEV_API_KEY` is set — GUI Start refuses without it.
- Confirm the operator is **running** (not paused/stopped) at `http://localhost:3000/`.
- The issue needs the `agent` label (or your `TRACKER_LABEL`).
- Both terminals must stay open: the app and the Inngest dev server.
- A ticket already marked running, queued, pull request opened, or needs you will not be picked up again.
- GitHub calls need `gh auth login` (or `GITHUB_TOKEN`).

## More detail

- [How to run](docs/HOW_TO_RUN.md) — the same loop, in shorter notes
- [How I use this](docs/USAGE.md) — operator GUI, profiles, grill, attention, Telegram
- [MCP and plugs](docs/MCP_AND_PLUGS.md) — ports, Jev, coder MCPs (not control-plane design fields)
- [UC1 stress ledger](docs/STRESS_UC1.md) — Wave Docs checklist and scorecard
- [Continuity](docs/CONTINUITY.md) — what is done and what is next
