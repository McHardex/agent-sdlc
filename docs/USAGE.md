# How I use this

One **active profile** at a time. Machine `.env` is the default; a profile can override repo, tracker, notifier, and keys. Switching profiles does **not** wipe history — each keeps its own jobs under `.data/workspaces/<id>/`.

You only need **one** profile. Extra profiles are optional (different repo or notify channel). Fresh installs get a single profile named **Main**.

Hosting comes later. Same app, laptop first.

## Daily loop

1. Start the app and Inngest (see [HOW_TO_RUN.md](./HOW_TO_RUN.md)).
2. Open **http://localhost:3000/**.
3. Confirm **Right now** looks right (repo, tickets, coder, alerts).
4. Hit **Start**. **Ticket Intake** (pulls new labeled tickets into the worker so coding can start) and workers accept tickets and review follow-ups.
5. Open an `agent`-labeled issue on that repo (or Jira if configured).
6. **Pause** or **Stop** when you don’t want new work.
7. Optional: add another profile and **Use this profile** (auto-stops first).

## Start / Pause / Stop

| State | New tickets / reviews | In-flight |
|---|---|---|
| **running** | Accepted | Continue |
| **paused** | Skipped | Can finish |
| **stopped** | Skipped | Can finish |

Webhooks still return HTTP 200 when paused/stopped — we just don’t enqueue work.

## Concurrent coder slots

The operator GUI (profile form on **http://localhost:3000/**) exposes **Concurrent coding slots** as `maxConcurrentCoders`: how many Cloud Agents may code at once for that profile. The default is **3** (you can set **1–10**). When every slot is busy, new tickets wait for a free slot; priority and stack dependencies still decide which jobs fill the slots.

## Secrets & notify

- Prefer keys in `.env`.
- UI blanks on save = keep what’s stored.
- **`GITHUB_TOKEN`** — GitHub personal access token for the GitHub Issues tracker (repo access). Machine-level / sensitive; not stored per workspace. Fallback: `gh auth login`. Jira API tokens stay on the profile under Settings → Tickets.
- **NotifierPort** is one plug (`NOTIFIER` + `NOTIFIER_*`, or workspace `notifierSettings`). Pick Telegram, Slack, webhook, or console. **Send test notification** proves it.
- **Cloud Agent Coder** and **Manager LLM** share `CLOUD_AGENT_CODER_API_KEY` (today: Cursor).
- Telegram: needs-a-decision pings include ticket context + tap buttons when options are clear (plus Skip). Ask clarifying questions first if you need facts; type answers when buttons aren’t enough. While a job is **running**, your messages steer the same Cloud Agent. **Voice notes** are transcribed by Voice STT (`VOICE_STT_API_KEY`; today Gemini AI Studio). After a morning briefing (or when nothing is waiting), free-text is understood by Manager LLM (`briefChatUnderstand`) — not Judge — then the manager answers, continues a PR, or asks which item. Status asks (“what’s running?”) use live factory status. Slack will reuse the same reply path later.
- **Cloud Agent Coder** — the hosted Cursor Cloud Agent that opens the pull request. Models discovered from your Cursor Cloud Agents account (`GET /v1/models`); Judge picks cheap / standard / strong per ticket; if discovery fails, Cursor’s own account default is used.
- Cloud Agent Coder mode: Judge chooses plan-first vs implement-directly per ticket (asks you only when unsure). You do not have to say “plan” or “agent.”
- **Grill** is a relentless interview that stress-tests a plan, decision, or idea. When the ticket is foggy, Judge opens Matt grilling over Telegram (`## Grill round N`) until things are clear; clear tickets skip it.
- **Wayfinder** plans a large/foggy effort as a shared map of decision tickets, resolved one at a time until the way is clear. Stacked delivery runs that map (`## Wayfinder`) before layer coding; reply until the map is clear.
- **Ticket Intake** — pulls new labeled tickets into the worker so coding can start.
- **Cloud Agent seat** — a limited number of seats for Cloud Agents running at once, like chairs at a table (set in the Operator UI).
- **Stacked PRs** — breaks one ticket into ordered pull requests that land in sequence.
- **PR Readiness Check** — checks that the PR is ready to call done: real URL, acceptance criteria, and Verification in the body.
- **Two Matt review layers** — (1) **pre-PR in-agent** (`verifyContract.ts` / `runJob` appends `formatVerifyBrief`): heavy/risky tickets get a **required phase** — implement → self-checks → `matt-pocock-code-review` Spec+Standards (playbook embedded in the brief) → fix loop → Verification → **open PR last**. Light/docs explicitly skip that phase; Judge **P2** priority skips it too (same as light — [MATT_SKILLS.md](./MATT_SKILLS.md)). **No Manager LLM** on this path — the Cloud Agent runs the skill itself. (2) **post-PR quality gate** (`qualityGate.ts`): Manager LLM re-runs the same axes after the PR opens (unchanged, separate). You stay out of both unless retries exhaust. Once a PR is open, **automated** follow-ups from the factory (quality gate fixes, review comments, brief continue) share **3 per PR** — see shared cap in [MATT_SKILLS.md](./MATT_SKILLS.md); you can still **steer** an active agent on needs_you.
- See [MATT_SKILLS.md](./MATT_SKILLS.md).
- Attention: Judge routes each result to **now** (interrupt), **digest** (morning briefing), or **silent**, and logs why. Digests keep that reason in the briefing.

## Prove a profile switch (optional)

1. Add a second profile with a different repo or notifier.
2. Start on the first; note job count under **Right now**.
3. Switch — previous `jobs.json` is untouched.
4. Switch back — same history.

Check plugs anytime: `npx tsx src/show-plugs.ts`.
