# How to run — UC1 (developer loop)

## What “done” means for UC1

1. You open a GitHub issue with the **`agent`** label.
2. Operator is **running** (GUI Start). Intake picks it up; the worker opens a PR via **Cloud Agents** (with `Fixes #N`).
3. The issue gets a comment with the PR link.
4. You get a notify (Telegram / Slack / webhook / console) — often after attention routing (`now` / `digest` / `silent` + why).
5. Budget / serial queue / dedupe still protect you; worker logs every outcome.

Meetings (UC2) are **frozen**. Design tools (Figma, etc.) are **Cloud Agent MCPs** only — not control-plane fields (no `designFileKey`).

## Always need these two

1. App: `npx tsx src/index.ts` → operator at `http://localhost:3000/`
2. Inngest Dev: `npx inngest-cli@latest dev -u http://localhost:3000/api/inngest`

Then open the GUI, set the profile coding repo (+ notifier if you want), and hit **Start**. Details: [USAGE.md](./USAGE.md).

If `NOTIFY_WEBHOOK_URL=http://127.0.0.1:8788/notify`, also run the local catcher (otherwise the webhook is down — the worker still prints to the console and comments on the issue):

```bash
npx tsx src/notifySink.ts
```

## Operator UI (profiles)

Open **http://localhost:3000/** after the app is up. Create/switch **profiles**, set the coding repo + plug overrides, then **Start**.

- Start refuses without a profile **coding repo** and `JEV_API_KEY` (env or profile).
- For GitHub, the coding repo scopes which repo’s `agent`-labeled issues are listed. Each ticket’s `repoUrl` still comes from that issue/PR (Jira: body `repoUrl:` / `repo:`, or `JIRA_DEFAULT_REPO_URL`).
- State lives under `.data/workspaces/<id>/` and `.data/active.json` (gitignored). Env remains the deploy default; profile settings override.

## Env (see `.env.example`)

| Var | Role |
|---|---|
| `CURSOR_API_KEY` | Cloud Agents coder — **required** |
| `JEV_API_KEY` | **Required** — TypeSafe console API key (`apikey_…`); no rules fallback |
| `TRACKER_LABEL` | Issue label to watch (default `agent`) |
| `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` | Telegram alerts + inbound replies (message bot, then `npx tsx src/telegramChatId.ts`) |
| `SLACK_WEBHOOK_URL` | Slack outbound alerts |
| `NOTIFY_WEBHOOK_URL` | Generic ping (or `http://127.0.0.1:8788/notify` + notifySink) |
| `GITHUB_WEBHOOK_SECRET` | GitHub HMAC — webhooks primary; 15m cron still polls as backup |
| `CODER_STARTING_REF` | Optional base branch (unset: repo default, else `main`) |
| `JIRA_BASE_URL` + `JIRA_EMAIL` + `JIRA_API_TOKEN` | Optional Jira tracker (overrides GitHub when set) |
| `JIRA_JQL` | Optional Jira query (default: your open assigned issues) |
| `JIRA_DEFAULT_REPO_URL` | Jira only — fallback if issue has no `repoUrl:` / `repo:` |
| *(MCPs)* | Enable on Cloud Agents in Cursor (Figma, etc.) — not configured here |
| `LOG_LEVEL` | `debug` / `info` / `warn` / `error` (default `info`) |
| `STALE_RUNNING_MS` | Auto-abandon stuck `running` (default 40m) |
| `STALE_QUEUED_MS` | Auto-abandon stuck `queued` (default 24h) |
| `COST_PER_MILLION_*` | Backup token rates if billed cost is not ready yet |

Check active plugs: `npx tsx src/show-plugs.ts`

Layer tests (Jev integration, no live TypeSafe): `npm test`  
Live Jev smoke (needs `JEV_API_KEY`): `npx tsx src/smoke-jev-live.ts`

## Pick up tickets

Operator must be **running**. Then:

```bash
npx tsx src/intake.ts
```

Issues need the **`agent`** label. Intake prints ticket id, title, and link.

### Human-ask vs URL `?`

Rules Jev treats any `?` in ticket text as **needs you** (no coding run). **`?` inside URLs is ignored** — links are stripped first (see `src/jev.ts`). Example query-string URL that does **not** ask the human: `https://example.com/path?foo=1&bar=2`.

## Reviews + merge conflicts

Open agent PRs are watched for:

- new human conversation / line comments / submitted review bodies
- merge conflicts with the base branch (rebase follow-up)

Cron does this every 15m. To run now:

```bash
npx tsx src/reviewIntake.ts
```

After a fresh PR open, the job loop also checks mergeable state and asks the coder to resolve conflicts before treating the ticket as done.

## Morning digest anytime

```bash
npx tsx src/send-briefing.ts
```

Writes `lastBrief.json` for the active workspace. After that, Telegram idle chat (text or voice) is **understood first** by Gemini (`src/briefChatUnderstand.ts`), then the manager answers or kicks a PR follow-up. Jev is **not** on that path (it still judges `needs_you` replies, classify, grill, attention, PR watch, CI).

Needs `GOOGLE_GENERATIVE_AI_API_KEY` for brief Q&A / voice transcription.

## GitHub webhooks (local via tunnel — no permanent host)

GitHub cannot hit `localhost`. Use a temporary public tunnel while you develop.

1. Keep `GITHUB_WEBHOOK_SECRET` set in `.env` (same value as the GitHub webhook secret).
2. Run the usual two processes: app (`npx tsx src/index.ts`) + Inngest Dev.
   Cron still polls every 15m as a backup if a delivery is missed.
3. Open a third terminal and tunnel port 3000:

```bash
npx cloudflared tunnel --url http://localhost:3000
```

Copy the printed `https://….trycloudflare.com` URL.

4. Repo → Settings → Webhooks → Add / edit webhook:
   - Payload URL: `https://….trycloudflare.com/api/github/webhook`
   - Content type: `application/json`
   - Secret: same as `GITHUB_WEBHOOK_SECRET`
   - Events: **Issues**, **Issue comments**, **Pull request reviews**, **Pull request review comments**
5. Restart the app so boot logs show `ticketIntake: github-webhooks (+ 15m poll backup)`. In GitHub → Recent Deliveries, redeliver until you see **200**.

When the free tunnel URL changes (new `cloudflared` run), update the GitHub payload URL. Manual intake (`npx tsx src/intake.ts`) still works anytime.

### Later: real host

Same webhook path on a stable URL (e.g. `https://agent.sinmisola.nl/api/github/webhook`).

## Deferred (not UC1)

- Jira live smoke (adapter ready)
- Slack **inbound** replies / stable host (outbound Slack already works)
- Meetings (UC2) — frozen until asked
