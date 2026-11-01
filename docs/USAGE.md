# How I use this

One **active profile** at a time. Machine `.env` is the default; a profile can override repo, tracker, notifier, and keys. Switching profiles does **not** wipe history — each keeps its own jobs under `.data/workspaces/<id>/`.

You only need **one** profile. Extra profiles are optional (different repo or notify channel). Fresh installs get a single profile named **Main**.

The two terminals in [HOW_TO_RUN.md](./HOW_TO_RUN.md) are necessary but **not enough**: intake and workers skip new work until you **Start** in the GUI.

Hosting comes later. Same app, laptop first.

## Daily loop

1. Start the app and Inngest (see [HOW_TO_RUN.md](./HOW_TO_RUN.md)).
2. Open **http://localhost:3000/**.
3. Confirm **Right now** looks right (repo, tickets, coder, alerts).
4. Hit **Start**. Start refuses without a profile **coding repo** and `JEV_API_KEY` (env or profile). Intake and workers then accept tickets and review follow-ups.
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

## Secrets & notify

- Prefer keys in `.env`.
- UI blanks on save = keep what’s stored.
- Notifier is your choice (Telegram, Slack, webhook, console). **Send test notification** proves it. A fresh **Main** profile picks telegram / slack / webhook / console from which env vars are already set — that is seed behavior, not a product “preferred” default.
- Telegram: needs-a-decision pings include ticket context + tap buttons when options are clear (plus Skip). Ask clarifying questions first if you need facts; type answers when buttons aren’t enough. While a job is **running**, your messages steer the same Cloud Agent. After a morning briefing (or when nothing is waiting), free-text / **voice** is understood first by a cheap Gemini step (`briefChatUnderstand`) — not Jev — then the manager answers, continues a PR, or asks which item. Status asks (“what’s running?”) use live factory status. Slack outbound works today; Slack inbound reuses the same reply path later.
- Coder models: discovered from your Cursor Cloud Agents account (`GET /v1/models`). Jev picks cheap / standard / strong per ticket; if discovery fails, Cursor’s own account default is used.
- Coder mode: Jev chooses plan-first vs implement-directly per ticket (asks you only when unsure). You do not have to say “plan” or “agent.”
- Ticket grill: before spending a Cloud Agent, Jev may ask one material product question (`## Grill`). Reply in Telegram (or buttons when options are clear). Your answer is appended as `## Human answer` and the grill is skipped on resume.
- Attention: Jev routes each result to **now** (interrupt), **digest** (morning briefing), or **silent**, and logs why. Digests keep that reason in the briefing.
- Design / docs tools: enable as Cloud Agent MCPs in Cursor. Put links in the ticket body — this app has no `designFileKey` or DesignPort fields.

## Prove a profile switch (optional)

1. Add a second profile with a different repo or notifier.
2. Start on the first; note job count under **Right now**.
3. Switch — previous `jobs.json` is untouched.
4. Switch back — same history.

Check plugs anytime: `npx tsx src/show-plugs.ts`.
