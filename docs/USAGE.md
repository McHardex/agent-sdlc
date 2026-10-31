# How I use this (workspaces)

I run one **active workspace** at a time. Env on the machine is the default; each workspace can override plugs (repo, tracker, notifier, Cursor key, Jev key). Switching workspaces does **not** wipe history — each profile keeps its own job memory under `.data/workspaces/<id>/`.

Hosting comes later. Same app, proven on my laptop first.

## Daily loop

1. Start the app and Inngest (see [HOW_TO_RUN.md](./HOW_TO_RUN.md)).
2. Open **http://localhost:3000/** — the operator UI.
3. Pick or create a workspace (`personal`, `work`, …).
4. Set **coding repo** (one repo per workspace in v1) and any overrides I need.
5. Hit **Start**. Intake and workers accept tickets and review follow-ups.
6. Open an `agent`-labeled issue on that repo (or let Jira feed in if configured).
7. When I need to stop accepting work: **Pause** (in-flight can finish) or **Stop**.
8. To switch profiles: activate the other workspace (auto-stops). Old jobs stay in the previous workspace’s files.

## What Start / Pause / Stop mean

| State | New tickets / reviews | In-flight |
|---|---|---|
| **running** | Accepted | Continue |
| **paused** | Skipped | Can finish |
| **stopped** | Skipped | Can finish |

Webhook deliveries still get HTTP 200 when paused/stopped — we just do not enqueue work.

## Secrets

- Prefer leaving keys in `.env` as deploy defaults.
- Paste overrides in the UI only when a workspace needs a different Cursor/Jev/Slack value.
- Blank secret fields on save = keep what is already stored.
- Nothing under `.data/` is committed.

## Prove a switch

1. Create `personal` and `work` with different `codingRepoUrl` / notifier.
2. Start on `personal`, run a job (or `npx tsx src/intake.ts` while running).
3. Activate `work` — personal `jobs.json` is untouched.
4. Activate `personal` again — same job history is still there.

Check plugs anytime: `npx tsx src/show-plugs.ts`.
