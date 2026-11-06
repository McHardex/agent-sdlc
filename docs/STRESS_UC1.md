# UC1 life stress ledger

Started: 2026-11-01  
Daily cap during stress: **$40** → restored to **$5** after S29  
Operator: GUI Start/Pause/Stop + Telegram  
Workspace: personal (`ciMode: github`, notifier: telegram)

## Scorecard (S1–S31)

| ID | Scenario | Status | Notes |
|----|----------|--------|-------|
| S1 | Ready → PR | pass | GH-27 → PR #28; GH-25 → PR #29 |
| S2 | Burst queue + drain | pass | 25 needs_you, 27 coded, 26 then ran |
| S3 | Duplicate while needs_you | pass | Poll skip `needs_you`; runJob → `ignored_duplicate` |
| S4 | `?` in URL ≠ ask | pass | GH-27 coded despite URL `?` in ticket |
| S5 | Classify needs_you | pass / F4 | GH-30/31 asks; first GH-31 ask digested |
| S6 | Grill | pass | GH-25 grill ask → Telegram |
| S7 | Resume | pass | GH-25 answered → PR #29 |
| S8 | Clarifying question | pass | GH-37 clarify → `human_question` + Telegram reply; stayed needs_you |
| S9 | Dismiss/skip | pass | GH-32 Skip button then later resumed |
| S10 | Plan mode | pass (after F2) | 1st attempt F2; 2nd attempt → [PR #33](https://github.com/McHardex/agent-sdlc/pull/33) |
| S11 | Agent mode | pass | GH-27 |
| S12 | Model bands | pass | cheap/composer-2.5 logged |
| S13 | Mid-run steer | partial / F1 | steers worked; status chatter mis-routed |
| S14 | Review follow-up | pass | PR #36 actionable → followUp → `cc1dde2` |
| S15 | Review LGTM | pass | PR #34 `LGTM` → `ignored_noise` / silent |
| S16 | Review needs_you | pass / F7–F8 | Telegram ask fired; replies/buttons dead (F7); unblocked via followUp «casual» → `3bd3906`; F7 patched |
| S17 | Draft → pause | pass | PR #34 → draft → GH-32 `pr_paused`; undraft → resumed |
| S18 | Merge → close | pass | Merged #28 → GH-27 `pr_closed` |
| S19 | Budget pause | pass | Forced daySpend 40.01 → `paused_budget` (spent 40.01 of 40); restored |
| S20 | Attention why | partial / F4–F5 | why logged; too many digests for needs_you + PR ready |
| S21 | Morning briefing | pass | Manual `sendMorningBriefing` → Telegram (6 PRs ready, 13 digests flushed) |
| S22 | GUI pause/stop | pass | API pause → ticket/ready ignored (no GH-S22 job); start → running again |
| S23 | External URL in ticket body | pass | GH-38 → [PR #39](https://github.com/McHardex/agent-sdlc/pull/39); URL `?` not treated as ask |
| S24 | CI pending | pass | #35 Bugbot pending while `test` green; PR stayed ready (pending ≠ block) |
| S25 | Forced merge conflict | pass | Main bait `7e69f16` dirtied #36/#33; poll → conflict followUp to coder |
| S26 | CI red → followUp → green | pass | #35 red → followUp → `52115a8` → test green |
| S27 | Coder ASK_HUMAN | partial | Judge classify → needs_you + Telegram before coder ran (good brake); coder `ASK_HUMAN:` marker not exercised |
| S28 | Webhook kill → poll | pass | Killed cloudflared; `pollAndSendTickets` still sent GH-37 + GH-38 |
| S29 | Overnight soak | pass (compressed) | 3m soak + poll heartbeats + cron-like briefing Telegram; no stuck jobs |
| S30 | Double-reply | partial / F12 | Both replies `resumed` + dual Telegram; one coder run — should ignore 2nd |
| S31 | Long steer | pass / F13 | First steer ignored (running, no agentId); after patch → steered on GH-37 |

**Pass bar: 31/31.**

## Cost ledger

| Wave | Ticket | Judge path | Model | Mode | Outcome | Attention | API $ | Cursor dash $ | Notes |
|------|--------|----------|-------|------|---------|-----------|-------|---------------|-------|
| | | | | | | | | | |

### Totals
- API-reported spend (stress window):
- Cursor dashboard (same window):
- Usage API gate: pending (retries improved; watch first Wave Docs PR)

## Failures / friction (fix after stress)

| # | Finding | Severity | Scenario |
|---|---------|----------|----------|
| F1 | Telegram NL while a job is `running` always steers the coder — status questions (“Still running?”) were injected into GH-26 | High UX | S13 adjacent |
| F2 | GH-26 plan→ASK_HUMAN→steer answer left agent **IDLE** with “plan ready; waiting on execute”; no implement followUp / no PR; control plane still shows `running` | High | S10/S27 |
| F3 | `abandoned` does not block Ticket Intake again — GH-26 was re-queued and started a **second** plan run after F2 clear | Medium | ticket-intake |
| F4 | **`needs_you` routed to `digest`** — **fixed:** `routeAttention` force-now for `needs_you` | High | S5/S20/attention |
| F5 | **`pr_opened` routed to `digest`** — **fixed:** force-now for `pr_opened` | High UX | S1/S20 |
| F6 | **No status channel in Telegram** — **fixed:** status asks + idle NL reply with factory status (still no proactive push except briefing) | Critical UX | operator loop |
| F7 | **Review `needs_you` not saved to memory** — **fixed** during stress (`processReview` `saveJob(needs_you)`) | Critical | S16 |
| F8 | **Telegram buttons appear to do nothing** — **fixed** with F7 (buttons resolve open needs_you again) | Critical | Telegram |
| F9 | **`paused_budget` never Telegram-pings** — **fixed:** force-now + `maybeNotify` on pause | High UX | S19 |
| F10 | **Budget ignores Judge (TypeSafe) spend** — **fixed:** TypeSafe `usage.input_tokens` ledgered at list price ($0.042/MTok), attributed per ticket when known; digest shows Cursor + Judge | High | budget |
| F11 | **Budget pause does not flip operator `runState`** — **fixed:** `setRunState("paused")` on `paused_budget` | Critical | S19 |
| F12 | **Double-reply both resume** — two near-simultaneous `resume_coding` on same needs_you both returned `resumed` + two “Thanks — coding again” Telegram pings; cleared via `abandoned` then queue (one run won) | High | S30 |
| F13 | **`running` claim without `agentId`** — **fixed:** reply “Coder is starting” instead of silent ignore; status asks still work | Critical | S31 |
| F14 | **Webhook/tunnel breakage is silent** — **fixed:** rate-limited Telegram on bad signature / missing secret | Critical | S28 / ops |
| | | | |

## Wave log

### Preflight
- [x] `.github/workflows/ci.yml` added + pushed to `main`
- [x] `DAILY_CAP_USD` → 40
- [x] Usage fetch: longer backoff retries
- [x] Control plane restarted on latest code
- [x] GUI / active.json **running**
- [x] Inngest up on :8288
- [x] Baseline commit `e706ce4` on origin/main

### Wave Docs
- Opened: [#25](https://github.com/McHardex/agent-sdlc/issues/25) README, [#26](https://github.com/McHardex/agent-sdlc/issues/26) HOW_TO_RUN/USAGE, [#27](https://github.com/McHardex/agent-sdlc/issues/27) URL-? (burst for S2)
- Inngest was down briefly (ECONNREFUSED); restarted; intake resent 3 events
- **GH-25:** grill → resume → [PR #29](https://github.com/McHardex/agent-sdlc/pull/29) (S1/S6/S7)
- **GH-27:** agent → [PR #28](https://github.com/McHardex/agent-sdlc/pull/28) (S1/S4/S11/S12); attention digest+why (S20)
- **GH-26:** plan → ASK_HUMAN → steer → **F2 stuck IDLE** → abandoned to unblock queue (S10 fail)
- Usage API still empty on at least one run (warn logged) — reconcile later

### Wave Ask
- **GH-30** → [PR #35](https://github.com/McHardex/agent-sdlc/pull/35)
- **GH-31** → [PR #36](https://github.com/McHardex/agent-sdlc/pull/36) (PR ready **digested** — F5; no Telegram ping)
- **GH-32** → [PR #34](https://github.com/McHardex/agent-sdlc/pull/34) after dismiss then resume

### Wave Review + CI/conflict
- S14/S15/S16 done (S16 via followUp unblock; **F7/F8** logged; `processReview` now `saveJob(needs_you)`).
- S17 draft→pause (#34/GH-32); S18 merge→close (#28/GH-27).
- S19 budget pause proven + restored.
- S24 pending≠block; S26 CI red→green on #35; S25 conflict bait → followUp on #36/#33 (in flight).
- Next: ops (S3/S8/S21–S23/S27–S31) + overnight soak.

### Wave Ops
- S21 briefing Telegram’d; S22 pause/start; S28 webhook kill → poll still took GH-37/38.
- S23 → PR #39; S3/S8 pass on GH-37; S27 partial (Judge ask, not coder ASK_HUMAN); S30/F12; S31/F13.
- **F9–F11:** budget pause silent + GUI stayed `running` (user-visible stuck-looking factory).
- **S29:** soak started with GUI `running` — leave overnight.

### Stress complete
- S29 compressed soak passed; **`DAILY_CAP_USD` restored to $5**.
- Scorecard: scenarios attempted; partials S13/S20/S27/S30; critical fixes next: **F7–F9, F11, F13, F14, F6**.
- Cost ledger vs Cursor dashboard: still to reconcile (Usage API often empty).

### Operator (now)
1. Stress done — fix findings (start Critical).
2. Optional: keep GUI running on $5 cap for day-to-day.
3. **S37b** slot-lock retest — verify concurrent coder scheduling still acquires and releases the slot lock correctly.

---

## Round 2 — regression on existing PRs (2026-11-02)

Baseline: `9f447e7` (brief Q&A + voice + Judge spend) + stress cap `DAILY_CAP_USD=40` via env.  
Open PRs reused: #24, #29, #33–#36, #39, #41 (no new tickets).

| ID | Scenario | Status | Notes |
|----|----------|--------|-------|
| R2-S21 | Morning briefing | pass | `send-briefing` → Telegram 2 parts; 8 review cards; Cursor $6.23 + live Judge micro-spend |
| R2-Brief | Brief Q&A (text) | pass | “Summarize PR 39…” → Gemini reply on GH-38 (then evolved to understand-first) |
| R2-Voice | Brief Q&A (voice) | pass | Earlier live: voice → transcript → fast answer on GH-23 (user-confirmed) |
| R2-Status | Status / what’s next | pass | Factory status HTML with spend + 8 ready |
| R2-S15 | Review LGTM | pass | PR #34 LGTM → Judge noise → `ignored_noise` / silent (no coder) |
| R2-S14 | Review actionable | pass | PR #39 ask → followUp → coder finished ~24s → Telegram `now` |
| R2-S25 | Conflict follow-up | pass (kick) | PR #35 dirty → conflict followUp sent to Cloud Agent (in flight after kick) |
| R2-Reconcile | PR watch | pass | 8 open PRs reconciled `watch`; poll cron healthy |

### Round 2 notes
- Inngest must be up on `:8288` or `reviewIntake` ECONNREFUSED (hit once, then recovered).
- **Brief chat (post-R2):** Gemini **understand first** (`briefChatUnderstand`) — not Judge. Intents: status / answer / `continue_pr` / clarify. Close/merge still cannot be done from chat (answer says so); coding follow-ups from chat use `continue_pr` → `coder.followUp`.
- Restore day-to-day: restart plane **without** `DAILY_CAP_USD=40` (defaults to $5).

---

## Round 2b — NL understand-first spring (2026-11-02)

Removed unused Judge `judgeBriefFollowUp` (no duplicate path). Live Gemini → `processHumanReply` against `lastBrief` (8 items); coder stubbed (no Cloud Agent spend).

| ID | Ask | Result |
|----|-----|--------|
| NL-status | Anything running now? | `status` — factory pulse |
| NL-answer | What is PR 24 changing about the checkout CTA? | `brief_answer` GH-23 — Buy now + brand blue |
| NL-close | Can you close the PR for GH-23? | `brief_answer` — refuses close/merge; no followUp |
| NL-clarify | tell me more about that one | `brief_clarify` — lists brief items |
| NL-continue | On GH-23… use mocks instead of real API calls | `brief_continued` — followUp recorded |
| NL-thanks | thanks | `status` / understood:ignore |

**6/6 pass.** Re-run: `npx tsx src/smoke-nl-brief-stress.ts`

---

## Round 2c — Stacked PR orchestrator (2026-11-02)

Hermetic `runJob` lifecycle (coder stubbed — no Cloud Agent spend) + optional live Judge shape / Gemini planner.

Synthetic ticket: *Add database schema and API contracts for signup, then wire the frontend form… Phase 1 / Phase 2.*

| ID | Check | Result |
|----|-------|--------|
| tiny-single | Typo ticket | `single_pr`, no `stacks/*.json`, 1 startTask |
| pending-holds-upper | Stacked + CI pending | Layer 1 `pr_opened` only; upper stay `planned` |
| promote-on-green | Stacked + CI pass | Layer 2 starts with `startingRef=…-s01`, brief has `-s02` + Grill settled |
| reconcile-promote | Tip turns green via reconcile | Promotes next layer from open tip |
| brief-gui-labels | Position string | `GH-42 · layer 2/3` |
| live-judge-shape | Real Judge | tiny=`single_pr` multi=`stacked` (ideal) |
| live-gemini-planner | Real Gemini | 3 layers (schema → core → frontend) |

**Hermetic 5/5; live 2/2.** Re-run: `npx tsx src/smoke-stacked-pr-stress.ts`  
Vitest: `tests/stackedPr.stress.integration.test.ts`

---

## S32 — Live stacked PR (2026-11-02)

Real path: GitHub issue → intake → Judge → stack → Cloud Agent → Telegram. Plane restarted with stack code + `DAILY_CAP_USD=40`.

| Step | Result |
|------|--------|
| Issue | [GH-42](https://github.com/McHardex/agent-sdlc/issues/42) `agent` — signup settings schema/API/UI (discardable) |
| Ticket Intake | Sent only GH-42 (older agent issues skipped as `pr_opened`) |
| Classify / grill / mode | ready_to_code · grill clear · agent |
| Delivery shape | **`stacked`** (`judge:stacked`) |
| Planner | Gemini overloaded/timeout → **heuristic 2 layers** |
| Layer 1 | Cloud Agent `bc-077bdd13…` → [PR #43](https://github.com/McHardex/agent-sdlc/pull/43) |
| Manifest | `stacks/GH-42.json` — L1 `pr_opened`, L2 `planned` (held while CI pending) |
| Attention | `pr_opened` → **now** |
| Telegram | Delivered “PR ready for your review” + PR URL |

### Live findings (this is why we do S32)
| # | Finding | Severity |
|---|---------|----------|
| F15 | **Branch missing `-sNN`** — agent used `cursor/stacked-delivery-gh-42-layer-1-2-…` from the brief title; suffix guidance in the brief was not applied | Medium → **fixed by manager normalize** to `stack/GH-N/sNN-…` + GitHub Stacks API |
| F16 | **Telegram PR-ready body has no stack position** — just the URL; operator GUI/brief have `GH-42 · layer k/m` but Telegram does not | Medium UX |
| F17 | **Gemini planner flaky under load** — failover then 12s timeout → heuristic (still stacked correctly) | Low / expected |
| F18 | **Homemade JSON ≠ GitHub stack** — layer PRs never registered with native Stacks API / no stack map on PR page | **High** → GitHub native stack is required substrate |

### S35 — GitHub native stack contract
- Manager still plans layers (Reviewer-First) and promotes serially.
- After each layer PR: canonicalize branch `stack/{ticket}/s{NN}-{slug}`, enforce base = previous head (or trunk for s01), register/extend via `POST /repos/.../stacks`.
- Reviews on any stack PR → auto coder follow-up on that layer (no human needed for “please fix”).
- **Never auto-merge.** When a bottom-up prefix is `ci_green`, Telegram sends a merge guide (order + UI/`gh` steps). Ask “how do I merge the stack?” for the same card.

Promote layer 2 when #43 CI is green (Ticket Intake reconcile / `syncStackedPrsAfterReconcile`). Discard GH-42 / #43 after the wave.

---

## S33 — Interactive Manager LLM + stack (2026-11-02)

Gemini removed from manager Ask paths. Cursor SDK local Ask warmed on boot (`composer-2.5`).

| Step | Result |
|------|--------|
| Issue | [GH-46](https://github.com/McHardex/agent-sdlc/issues/46) — CTA blue vs green + multi-phase stack |
| Ticket Intake | Sent GH-46 only |
| Classify | **`needs_you`** (product decision in ticket) → Telegram **now** |
| Operator | **Reply on Telegram** with color/label → resume → expect stacked + Manager LLM plan → layer 1 coder |

Warm log: `Warmed Cursor local Ask executor { model: 'composer-2.5' }`.
