# Continuity

## North star
Always-on out-of-the-loop worker for work. You manage; it executes. Plugs are swappable. Coding uses a hosted coder (Cursor Cloud Agents first), not a DIY sandbox loop.

## Locked
- Budget: $100/month, $5/day guard, one coding job at a time until cost is known
- Sandbox: **personal** GitHub + personal Cursor subscription
- Roles: **manager** = this app (tickets, budget, notify); **coder** = Cloud Agents only
- Tickets: `TrackerPort` — GitHub Issues today; company Jira via Automation→webhook (no org API key); personal Jira API optional
- Notify: `NotifierPort` — Telegram today; Slack OAuth channel/DM later (webhook URL = personal only)
- Coder: `CoderPort` — Cursor Cloud Agents today; other hosted coder later; MCPs on the coder adapter only
- Jev = decision PA that protects coder time (no stepped Cloud Agent runs for efficiency)
- Quality: DoD, review follow-ups, acceptance criteria, retry caps
- Morning briefing: one short unprompted update (manual first, scheduled later)

## Current phase
**UC1 personal path done** (GitHub Issues + Cursor Cloud Agents + Telegram; brakes, stacks, slots, Manager Ask, pre-PR quality in tree). Ops leftovers: **stable host** → Slack OAuth notify → Jira Automation push intake; live quality smoke (S38). UC2 frozen.

## Plug decisions (locked 2026-11-04)
- Architecture = **ports** (Tracker / Coder / Notifier / CI / Memory). Vendors are adapters — not the product identity.
- **Jira company:** do **not** require org API token. Use **Jira Automation (or similar) → POST our intake webhook** with shared secret; scope = boards that enable the rule. Personal Atlassian API+JQL OK when you own the site.
- **Slack company:** Slack **app + OAuth**; operator picks **channel or DM**. Incoming webhook URL = personal quick path only.
- **Coder:** `CoderPort` today = Cursor Cloud Agents; other hosted coder later. MCPs stay on the coder adapter.
- Docs: [architecture-onion.html](architecture-onion.html) (system diagram + onion), README + MCP_AND_PLUGS port-first.
- **Next engineering:** host the plane on **Oracle Always Free** ([HOSTING.md](HOSTING.md)), then Slack OAuth notify, then Jira push intake.
- **Matt skills:** grill / wayfinder / matt-pocock-code-review wired into brakes; architecture skill deferred UC3 — [MATT_SKILLS.md](MATT_SKILLS.md). Factory cron owns skill updates (~60d).

## Done
- 2026-10-30: Core files: `ports.ts`, `runJob.ts`, `demo-run.ts`, `memory.ts`, `notifier.ts`, `briefing.ts`, `worker.ts`.
- 2026-10-30: Local demo checklist proven (classify, PR, duplicate, budget, needs_you, memory, notify, briefing).
- 2026-10-30: Inngest `worker/ticket.received` runs the same checklist with fake plugs (ready → PR notify; `?` in text → needs_you).
- 2026-10-30: Thin E2B CoderPort opens real PRs on company sandbox; GitHub auth via `gh auth token`.
- 2026-10-31: Design = MCP-only (REST removed). Company org Cloud Agents path abandoned.

## Test repo
- **Active:** https://github.com/McHardex/agent-sdlc (private, personal)
- **Old (abandoned for Cloud Agents):** `housinganywhere/agent-sdlc-sandbox`

## UC1 done criteria (met on personal)
- `agent` issue → PR without pasting code ([GH-5](https://github.com/McHardex/agent-sdlc/issues/5) → [PR #6](https://github.com/McHardex/agent-sdlc/pull/6))
- PR body includes `Fixes #N`; issue gets PR comment
- Notify reaches webhook sink (or console)
- Worker logs outcomes; budget/queue/dedupe remain
- Plugs: GitHub tracker + CI, Jev, **Cloud Agents** coder (MCPs on the agent, not here)

## UC1 remaining (architecture)
- [x] Cloud Agents only coder (E2B removed)
- [x] agentId on jobs + review follow-up lookup
- [x] No design port — tools are coder MCPs only
- [x] GitHub TrackerPort + Jira adapter (live Jira token optional)
- [x] Confirm auto-intake for #9 / #10 (15m cron) — both closed with PRs overnight
- [x] Log Cloud Agent token usage per run
- [x] Budget USD from Cloud Agents usage cost (billed/list cents; token estimate only if cost missing; no fake flat fee)
- [x] GitHub webhooks for tickets + reviews (`/api/github/webhook`; 15m poll backup when secret set)
- [x] Slack NotifierPort (`SLACK_WEBHOOK_URL`)
- [x] Proactive merge-conflict follow-up (job loop + 15m review poll) + submitted PR reviews in comment poll
- [x] Real Jev live smoke via TypeSafe `/v1/systemone` + `JEV_API_KEY`
- Deferred (ops / next): stable host, Slack OAuth notify, Jira Automation push intake, live pre-PR quality smoke (S38), UC2 meetings

## Next exact step
1. [x] **Ticket grill** — Jev `grillTicket` before coder; `## Grill` → `needs_you`; human answer / `## Grill settled` skips re-grill
2. [x] **Attention router** — `routeAttention` now|digest|silent **+ why**; digest stores reason; used by runJob / reviews / PR reconcile
3. [x] **Live stress-test** — GH-23 → needs_you (Telegram now+why) → human answer resume → skip grill → Cloud Agent (`composer-2.5`) → [PR #24](https://github.com/McHardex/agent-sdlc/pull/24); pr_opened → digest+why. Hermetic: `tests/brakes.stress.integration.test.ts`.
4. [x] **Stacked PRs (orchestrator)** — Jev `chooseDeliveryShape` (default single); cheap planner → `stacks/<ticket>.json`; code layer 1 only; promote next on `ci_green` / merge; branch suffix `-sNN` on repo convention; brief/GUI show stack position.
5. [x] **Stacked PR stress** — live S32 GH-42→PR#43; F15/F16 noted.
6. [x] **Manager Ask (Cursor)** — replaces Gemini for stack plan + brief understand/answers; warm on boot; same Cursor key as coder; no heuristic — Ask down ⇒ wait/retry. Voice = type-only until STT plug.
7. [x] **Pre-PR quality** — verify bands, Verification DoD, Manager Ask defense, context-rich review classify, review lessons, retry cap (hermetic tests; live S38 pending).
8. [x] **Docs: ports-first architecture** — onion HTML system diagram + README / MCP_AND_PLUGS / CONTINUITY plug decisions.
9. [ ] **Host the plane** — Oracle Always Free VM + HTTPS ([HOSTING.md](HOSTING.md)); public URL for webhooks.
10. [ ] **Slack OAuth NotifierPort** — workspace install; channel or DM destination.
11. [ ] **Jira Automation push intake** — no company API token required.

## Blockers
- Cursor Cloud Agent unit cost still unknown
- Telegram inbound needs a receive path (long poll or webhook; webhook implies tunnel until hosted)
- (cleared) Manager E2E GH-5 → PR #6; Cloud Agents API; UI proof PR #3

## Session log
- 2026-11-04: Detailed architecture inventory HTML (full feature map) beside high-level onion.
- 2026-11-04: Ports-first docs — architecture-onion system diagram; README/MCP_AND_PLUGS agnostic; locked Jira Automation push + Slack OAuth; next = host.
- 2026-11-05: Matt Pocock skills subset installed (grill, wayfinder, matt-pocock-code-review, improve-codebase-architecture); multi-round grill + wayfinder gate + Spec/Standards defense; archpresent removed.
- 2026-11-04: Pre-PR quality gates committed (verify/defense/review context/slot lock).
- 2026-11-02: **GitHub native stacks required** — Stacks REST API + short `stack/GH-N/sNN-…` branches + base chain; JSON manifest is cache only. Reviews on stack PRs auto-follow-up; **no auto-merge** — Telegram merge guide (order + `gh`/UI steps).
- 2026-11-02: Manager Ask — Cursor SDK local (`tools: []`) replaces Gemini for stack + brief; warm on boot; fail=wait.
- 2026-11-02: Live S32 GH-42 → PR #43 stacked layer 1; Telegram now; L2 planned until CI green.
- 2026-11-02: Stacked PR stress — gate / hold-upper / promote / reconcile / labels; live Jev tiny=single multi=stacked; Gemini planned 3 layers.
- 2026-11-02: Stacked PRs — manager-owned manifests + Jev delivery shape + Gemini planner; sequential Cloud Agent layers; promote on CI green.
- 2026-11-02: Brief/idle Telegram chat — **Gemini understand first** (`briefChatUnderstand` + voice transcription); Jev **off** that path. Jev still owns classify / grill / attention / PR / CI / `needs_you` replies.
- 2026-11-01: Stripped Figma/design special-casing (`designFileKey`, Design context brief, parseDesignRefs) — MCPs stay on Cloud Agents only.
- 2026-10-31: Removed legacy `src/demo-*.ts` + `demoHelpers` (Vitest helpers own hermetic doubles). Stress plan = real-data E2E only (tomorrow).
- 2026-10-31: Live stress GH-23 → PR #24 — classify ask → resume → grill skip → agent → attention digest+why.
- 2026-10-31: Attention router — `routeAttention` + `NotifyJudgment.reason`; digest/briefing show why.
- 2026-10-31: Ticket grill — `grillTicket` clear|ask before Cloud Agent; helpers + resume skip; integration tests.
- 2026-10-31: Jev `chooseCoderMode` (plan | agent | needs_you) — Cloud Agents `mode: plan` then auto implement followUp; human only when Jev is unsure.
- 2026-10-31: Steer tier + Jev coder-model pick — `CoderPort.steer`, `ASK_HUMAN` contract, context-rich needs_you; models auto-discovered from Cloud Agents `GET /v1/models` (no paste UI); Telegram routes running→steer and needs_you+agentId→steer/followUp.
- 2026-10-31: Memory tighten — typed statuses, compaction, per-workspace budget; Jev judges PR watch (draft→pause, merged→close).
- 2026-10-31: Jev required (no rules fallback); digest → briefing; `npm test` Jev integration suite (demos removed).
- 2026-10-31: Jev required (no rules fallback); digest queue → morning briefing; noise ≠ needs_you.
- 2026-10-31: Workspace store + operator UI (start/pause/stop, per-workspace memory, plug overrides). Docs: USAGE.md.
- 2026-10-30: Started build. User pastes code; agent guides.
- 2026-10-30: First demo passed (classify, PR, duplicate).
- 2026-10-30: Second demo passed (budget pause + needs_you).
- 2026-10-30: MemoryPort demo passed (three jobs listed).
- 2026-10-30: NotifierPort demo passed (PR + needs_you only; no budget spam).
- 2026-10-30: Morning briefing demo passed (one digest from memory).
- 2026-10-30: Inngest worker path passed (fake coder, two events).
- 2026-10-30: Test repo created: housinganywhere/agent-sdlc-sandbox.
- 2026-10-30: README seeded in sandbox (`Homepage title: Hello`).
- 2026-10-30: Cloud Agents shows many HA repos but not agent-sdlc-sandbox yet.
- 2026-10-30: Search for agent-sdlc returned nothing. User cannot access org app install settings.
- 2026-10-30: User cannot ask org admin; need alternate to Cloud Agents for now.
- 2026-10-30: Chose option B — temporary thin E2B CoderPort (not agent.ts DIY loop). Env already has E2B + GITHUB_TOKEN.
- 2026-10-30: Thin coder proven: PR https://github.com/housinganywhere/agent-sdlc-sandbox/pull/1 (ran with gh auth token; .env fine-grained PAT lacked repo access).
- 2026-10-30: Locked GitHub auth to `gh auth token` for local runs; skipped HA fine-grained PAT approval.
- 2026-10-30: Skipped personal Cursor; stay on company Cursor + temporary coder. Moving to quality/follow-up loop.
- 2026-10-30: followUp proven on PR #1 branch (`pushed: true`); `worker/review.received` registered in Inngest.
- 2026-10-30: TrackerPort stub + intake map proven (`SANDBOX-1` → `worker/ticket.received` payload).
- 2026-10-30: Full intake→Inngest→thin coder E2E: PRs #2 and #3 (duplicate runs — need ticketId dedupe).
- 2026-10-30: ticketId dedupe proven via demo-dedupe (`pr_opened` then `ignored_duplicate`).
- 2026-10-30: Claim-before-code + Inngest concurrency 1; demo-dedupe still passes (second sees `running`).
- 2026-10-30: Unregistered legacy `triageEvent` from live serve (personal-repo learning path offline).
- 2026-10-30: Review classify proven (`needs_you` / `ignored_noise` / `followed_up`) via demo-review.
- 2026-10-30: MemoryPort persists to `.data/jobs.json`; cross-process dedupe proven; `.gitignore` added.
- 2026-10-30: Coder retry cap proven (recover after 2 fails; exhaust → needs_you after 3).
- 2026-10-30: Morning briefing cron registered (`0 8 * * 1-5`); manual send reads persisted jobs (9 recorded).
- 2026-10-30: Budget helper proven (`0 → 0.1 → 0.2`); worker reads spend; `pr_opened` records cost.
- 2026-10-30: Budget pause proven (`spent 5 of 5`, coder not called).
- 2026-10-30: DoD stub proven (valid PR URL+task ok; empty task / bad URL fail); wired into runJob retry loop.
- 2026-10-30: Intake cron registered (`*/15`); fixed intake.ts top-level await so worker can import it.
- 2026-10-30: Checkpoint commit `2725bfe` on `main` (no `.env` / `.data`). Starting Slack NotifierPort.
- 2026-10-30: Slack skipped as non-critical; marked deferred. Resume on UC1 core hardening.
- 2026-10-30: Intake skips tickets with memory status running/pr_opened/needs_you (SANDBOX-1 → skipped: 1, sent: 0).
- 2026-10-30: Added JSDoc/policy comments on ports + runJob/intake/dod/budget/coder/worker/memory.
- 2026-10-30: Monthly $100 cap added beside daily $5; pause demos pass (month + day).
- 2026-10-30: Queue-if-busy: ready tickets become `queued` while any job is `running` (demo: coderCalls 0).
- 2026-10-30: Queue drain: after slot frees, oldest queued runs (`jobState` latest-status); hermetic demo coded E then B.
- 2026-10-30: Acceptance criteria in DoD + thin coder PR body (`## Acceptance`); missing body fails DoD.
- 2026-10-30: PR body uses repo template when present (`prTemplate.ts`); otherwise Acceptance fallback.
- 2026-10-30: DoD criteria coverage is content-based (any section); agent fallback is `## Agent verification`, not a fake Acceptance heading.
- 2026-10-30: CiPort in quality gate (permissive default; scripted red→green / exhaust proven).
- 2026-10-30: CI retries use followUp on same branch (demo: startCalls 2 across 2 jobs, followUpCalls 3).
- 2026-10-30: CiObservation pass|fail|pending; pending skips followUp; `githubCi` live on sandbox PR#1 → pass (no checks).
- 2026-10-30: Figma MCP authenticated (whoami ok). Sandbox file https://www.figma.com/design/cfP0AyuQwFo2CTEaWJFq7E on personal team. DesignPort stub added.
- 2026-10-30: Documented MCP-vs-ports model (`docs/MCP_AND_PLUGS.md`); `plugs.ts` registry; Figma REST DesignPort (+ mock demo).
- 2026-10-30: runJob pulls DesignPort into `## Design context` before coding; tracker has SANDBOX-UI-1 with Figma file key.
- 2026-10-30: GitHub Issues TrackerPort (`TRACKER_REPO` + label `agent`); webhook NotifierPort (`NOTIFY_WEBHOOK_URL`); intake/worker use `loadPlugs()`.
- 2026-10-30: Intake prints ticket id + title (and skips) instead of only event ids.
- 2026-10-30: Intake prints ticket URL; ticket dedupe uses latest status (abandoned no longer blocks).
- 2026-10-30: Every job finish logs `job <id>: <status>`; console notify uses clickable OSC-8 URLs.
- 2026-10-30: PRs for `GH-N` tickets include `Fixes #N` so merge auto-closes the issue.
- 2026-10-30: On `pr_opened` for `GH-N`, comment on the issue with the PR link.
- 2026-10-30: Review intake polls open agent PRs for new comments → `worker/review.received`; briefing uses latest ticket status.
- 2026-10-30: `send-briefing.ts` on demand; review followUp notifies.
- 2026-10-30: Reverted P1-hold-for-digest — PR-ready always pings; Jev owns notify judgment.
- 2026-10-30: JevPort (`jev.ts`) — classify + shouldNotify; renamed from mistaken “Jeff”.
- 2026-10-30: Real Jev adapter (`jevAi.ts` / `typesafe-ai/jev`) behind plugs when `AI_GATEWAY_API_KEY` is set.
- 2026-10-31: Deferred paying for Jev/OpenRouter; keep rules stand-in.
- 2026-10-31: UC2 slice — MeetingPort + extract Action:/todos → tickets; meeting intake + cron hook; HOW_TO_RUN.md.
- 2026-10-31: Freeze UC2 in intake cron; UC1 harden — notifySink, show-plugs, .env.example; coder empty-commit fix; E2E GH-6 → PR #7.
- 2026-10-31: MCP-first design context — brief always carries Figma URL for get_design_context; REST token demoted to optional pre-fetch.
- 2026-10-31: Removed Figma REST entirely; design context = MCP on Cloud Agents only.
- 2026-10-31: Decision — recreate sandbox under personal GitHub + personal Cursor sub; drop company org as dependency.
- 2026-10-31: Personal repo `McHardex/agent-sdlc`; Cloud Agents PR #1; Figma MCP proven on Tife file.
- 2026-10-31: `cloudAgentsCoder` + `resolveCoder` — `CURSOR_API_KEY` selects Cloud Agents over E2B.
- 2026-10-31: Manager E2E GH-5 → PR #6; pending CI treated as PR-ready; Jev ignores `?` inside URLs; TrackerPort docs for Jira-later.
- 2026-10-31: Removed E2B DIY coder; review follow-ups resolve Cloud Agent id from memory.
- 2026-10-31: Cloud Agents starting ref falls back to `main` (new-repo default); `CODER_STARTING_REF` still overrides.
- 2026-10-31: Structured console observability (`src/log.ts`) — intake/cron/reviews/job/coder poll heartbeats/boot plugs; notify soft-fail stays visible.
- 2026-10-31: Stale memory fix — `running` >40m / `queued` >24h → append `abandoned` on intake+runJob; LOG_LEVEL filter; no more forever-blocked coder slot.
- 2026-10-31: Plain structured logs pushed to main; budget records token-based USD (Composer rates) with flat fallback.
- 2026-10-31: Dropped fake $0.10/PR — budget uses usage API `chargedCents`/`rawCostCents`, else labeled token estimate.
- 2026-10-31: Fresh E2E GH-18 → PR #19 — intake, Cloud Agents, issue comment, notify, plain logs. Usage API returned zeros (budget correctly skipped).
- 2026-10-31: Review E2E on PR #19 — comment → follow-up commit → notify. Morning briefing polished (spend + real tickets only).
- 2026-10-31: Dropped Linear from plan. GitHub webhooks + Slack notifier shipped; polling only when webhook secret unset.
- 2026-10-31: Jev AI env key renamed from `AI_GATEWAY_API_KEY` to `JEV_API_KEY` so the name says it is for Jev (GH-20).
- 2026-10-31: Local webhooks via Cloudflare tunnel (no permanent host); secret re-enabled.
- 2026-10-31: Webhook mode keeps 15m poll as backup (missed delivery / Inngest down).
- 2026-10-31: Conflict follow-ups — detect dirty open PRs in runJob + review poll; poll submitted reviews too; skip closed PRs.
- 2026-10-31: Hardened after stale closed-PR conflict queue — worker refuses closed PRs; poll writes `pr_closed`; cleaned bad seen ids.
- 2026-10-31: Dropped TRACKER_REPO / TRACKER_REPO_URL — coding repo always from issue/PR (or Jira `repoUrl:`); GitHub poll is label search.
- 2026-10-31: Jev calls TypeSafe `api.typesafe.ai/v1/systemone` with console `JEV_API_KEY` (not Vercel Gateway); live smoke PASS.
- 2026-10-31: CiPort tightened — workspace `ciMode`, soft failures → `jev.judgeCi`, `needs_you` on ambiguous; `tests/ci.integration.test.ts` replaces `demo-ci`.
- 2026-10-31: Removed DesignPort — design is coder+MCP; Jev = decision PA protecting coder time (`docs/MCP_AND_PLUGS.md`).
- 2026-10-31: Reviews tightened — `processReview`; skip `pr_paused`/closed/noise (webhook + worker); `tests/reviews.integration.test.ts` replaces `demo-review`.
- 2026-10-31: Telegram NotifierPort alongside Slack/webhook/console — operator picks; Test notify + `telegramChatId.ts`.
- 2026-10-31: Operator UI locked — grouped settings, job list, explicit notifier; UC1 layer walk complete.
- 2026-10-31: Human NL replies — `processHumanReply` + Telegram long-poll inbox; Slack same processor later.
