# How to run — UC1 (developer loop)

## What “done” means for UC1

1. You open a GitHub issue with the **`agent`** label on the personal sandbox.
2. **Ticket Intake** (pulls new labeled tickets into the worker so coding can start) picks it up and the worker opens a PR via **Cloud Agents** (with `Fixes #N`).
3. The issue gets a comment with the PR link.
4. You get a notify (local sink or webhook) with the PR URL.
5. Budget / queue / dedupe still protect you; worker logs every outcome.

Meetings (UC2) are **frozen**.

## Operator UI (workspaces)

Open **http://localhost:3000/** after the app is up. Create/switch workspaces, set the coding repo + plug overrides, then **Start**. See [USAGE.md](./USAGE.md). State lives under `.data/workspaces/` and `.data/active.json` (gitignored). Env remains the deploy default; workspace settings override.

For external outage checks, operators can consult https://example.com/status-page.

## Always need these two

1. App: `npx tsx src/index.ts` → operator at `http://localhost:3000/`
2. Inngest Dev: `npx inngest-cli@latest dev -u http://localhost:3000/api/inngest`

If `NOTIFIER=webhook` and `NOTIFIER_WEBHOOK_URL=http://127.0.0.1:8788/notify`, also run the local catcher (otherwise the webhook is down — the worker still prints the PR link to the console and comments on the issue):

```bash
npx tsx src/notifySink.ts
```

## Env (see `.env.example`)

| Var | Role |
|---|---|
| `GITHUB_TOKEN` | GitHub personal access token for the GitHub Issues tracker adapter (repo access). Machine-level / sensitive — not per-workspace. Fallback: `gh auth login` |
| `TRACKER` + `TRACKER_*` (optional) | TrackerPort kind / Jira site defaults only. **Jira API token** = workspace in Operator → Tickets. No `TRACKER_REPO` lock — coding repo = workspace `codingRepoUrl` or ticket `repoUrl:` |
| `TICKET_INTAKE_WEBHOOK_SECRET` | Ticket Intake webhook HMAC — today GitHub; poll backup still runs |
| `CLOUD_AGENT_CODER_API_KEY` | Cloud Agent Coder + Manager LLM — today Cursor (**required**; shared key) |
| `CLOUD_AGENT_CODER_STARTING_REF` | Optional base branch (unset: repo default, else `main`) |
| `NOTIFIER` + `NOTIFIER_*` | NotifierPort — today Telegram / Slack / webhook / console |
| `JUDGE_API_KEY` | JudgePort — today TypeSafe Judge (**required**) |
| `VOICE_STT_API_KEY` | Voice STT — today Google Gemini AI Studio (Telegram voice notes) |
| *(MCPs)* | Enable on the coder host — not configured in this app |
| `CI_MODE` / `LOG_LEVEL` / `STALE_*` / `COST_*` | App infra (not vendor plugs) |

Check active plugs: `npx tsx src/show-plugs.ts`

Layer tests (Judge integration, no live TypeSafe): `npm test`  
Live Judge smoke (needs `JUDGE_API_KEY`): `npx tsx src/smoke-judge-live.ts`

## Pick up tickets

```bash
npx tsx src/ticketIntake.ts
```

Issues need the **`agent`** label. Ticket Intake prints ticket id, title, and link.

### Human-ask vs URL `?`

Rules Judge treats any `?` in ticket text as **needs you** (no coding run). **`?` inside URLs is ignored** — links are stripped first (see `src/judge.ts`). Example query-string URL that does **not** ask the human: `https://example.com/path?foo=1&bar=2`.

## Reviews + merge conflicts

Open agent PRs are watched for:

- new human conversation / line comments / submitted review bodies
- merge conflicts with the base branch (rebase follow-up)

Cron does this every 15m. To run now:

```bash
npx tsx src/reviewIntake.ts
```

After a fresh PR open, the job loop also checks mergeable state and asks the coder to resolve conflicts before treating the ticket as done.

## Quality — two Matt review layers

| Layer | Who | When |
|---|---|---|
| **Pre-PR in-agent** | Cloud Agent Coder only | Heavy/risky verify band: `runJob` appends `formatVerifyBrief(heavy)` — required sequence implement → self-checks → `matt-pocock-code-review` Spec+Standards (playbook embedded) → fix loop → Verification → **open PR last**. Logs `prePrMattRequired`. Light/docs skip. **No Manager LLM.** |
| **Post-PR quality gate** | Manager LLM | After the PR opens — same Spec+Standards axes (`qualityGate.ts`). Unchanged and separate from the in-agent loop. |

After a GitHub PR exists, automated `followUp` calls from the quality gate, review intake, and brief continue share **`MAX_POST_PR_AUTOMATED_FOLLOW_UPS` (3) per PR URL** (`src/postPrAutomatedCap.ts`). Pre-PR coding and human steer on an active agent are not counted. Details: [MATT_SKILLS.md](./MATT_SKILLS.md).

Hermetic coverage: `tests/verifyContract.unit.test.ts` (asserts required phase + open-PR-last for heavy). Details: [MATT_SKILLS.md](./MATT_SKILLS.md).

## Morning digest anytime

```bash
npx tsx src/send-briefing.ts
```

Writes `lastBrief.json` for the active workspace. After that, Telegram idle chat (text or voice) is **understood first** by Manager LLM (`src/briefChatUnderstand.ts`), then the manager answers or kicks a PR follow-up. Judge is **not** on that path (it still judges `needs_you` replies, classify, grill, attention, PR watch, CI).

Needs `VOICE_STT_API_KEY` for Telegram voice-note transcription (today: Gemini). Brief chat text uses Manager LLM (same Cursor key as Cloud Agent Coder).

## GitHub webhooks (local via tunnel — no permanent host)

GitHub cannot hit `localhost`. Use a temporary public tunnel while you develop.

1. Keep `TICKET_INTAKE_WEBHOOK_SECRET` set in `.env` (same value as the GitHub webhook secret).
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
   - Secret: same as `TICKET_INTAKE_WEBHOOK_SECRET`
   - Events: **Issues**, **Issue comments**, **Pull request reviews**, **Pull request review comments**
5. Restart the app and confirm boot logs include **`Connected pieces`** with `ticketIntake: "github-webhooks (+ 15m poll backup)"` (same summary as `npx tsx src/show-plugs.ts`). In GitHub → Recent Deliveries, redeliver until you see **200**.

When the free tunnel URL changes (new `cloudflared` run), update the GitHub payload URL. Manual Ticket Intake (`npx tsx src/ticketIntake.ts`) still works anytime.

### Production host (always-on, free)

Do **not** use Vercel/Netlify/Firebase for this app — they go idle or are serverless; webhooks need **24/7**.

See **[HOSTING.md](./HOSTING.md)** — Oracle Cloud Always Free VM + HTTPS + Inngest Cloud. Same webhook path on a stable URL (e.g. `https://agent.sinmisola.nl/api/github/webhook`).

## Deferred (not UC1)

- Jira Automation push Ticket Intake (needs host URL first)
- Slack OAuth notify (needs host URL first)
- Meetings (UC2) — frozen until asked

