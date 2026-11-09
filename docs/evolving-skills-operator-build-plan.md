# Build plan: Evolving skills loop (operator UI)

## Paste this prompt to the implementing agent

```text
Implement docs/evolving-skills-operator-build-plan.md exactly, phases 0–6 in order.

Repo: agent-sdlc. Scope: only skills under .agents/skills/ (auto-discover folders that contain SKILL.md).

Add a third operator tab "Skills" beside Desk and Usage (src/operatorUi.ts + src/operatorApi.ts). The tab shows per-skill version learning metrics (mean turns/task, comparisons) and a "Run learning pass" button. Also run the learning pass automatically on an interval and whenever a new skill folder appears.

No CI. No engineer feedback forms. No chat scraping. No company plugin work. Stdlib/Node preferred to match this repo; reuse existing operator auth and UI patterns.

When done: list files changed, how to open the Skills tab on :3000, and prove smoke/tests passed.
```

---

## Goal

Prove a **self-improving skills loop** on this laptop project before any company rollout:

1. Every skill in `.agents/skills/` has a `VERSION`
2. Passiveive telemetry events can be recorded (no human curation)
3. Metrics are aggregated into a durable JSON store
4. Operator UI (`:3000`) has a **Skills** tab to read improvement outcomes by skill/version
5. New skills are picked up **automatically**; owners can also trigger a learning pass **on demand**

## Non-goals

- CI / GitHub Actions eval gates
- Thumbs-up/down or `/feedback` commands
- Model fine-tuning
- Auto-rewriting `SKILL.md` from metrics (owners still edit skills; metrics only measure)
- Scraping prompts, code, or secrets into telemetry
- Supporting skills outside this repo
- Building a separate static `progress.html` site (the operator tab is the UI)

## Current repo facts the agent must respect

- Operator shell: `src/operatorUi.ts` (`OPERATOR_HTML`) — tabs today: **Desk**, **Usage**
- Operator API: `src/operatorApi.ts` — routes under `/api/operator/*`, auth via `requireOperatorAuthUnlessHealth`
- Skills live in: `.agents/skills/<skill-id>/SKILL.md`
- Known skills today (do not hardcode as the only list — **scan the directory**):

  - `grill-me`
  - `grilling`
  - `wayfinder`
  - `matt-pocock-code-review`
  - `improve-codebase-architecture`

- There is already a **factory skills update** cron (`src/skillsUpdateWorker.ts` / `src/skillsUpdate.ts`) that checks for upstream Matt skill bumps (~60d). **Do not conflate** that with this learning loop. Keep them separate. Optional: mention the distinction in the Skills tab copy (“Upstream updates” vs “Learning metrics”).

- Match existing operator UI CSS patterns (`.tabs`, `.tab`, `.tab.is-on`, panels, buttons). No new design system.

---

## Architecture (this repo)

```text
.agents/skills/<id>/
  SKILL.md
  VERSION                 # semver, required for learning attribution
  CHANGELOG.md            # bump notes

.data/ (or existing dataRoot())
  skills-learning/
    events.jsonl          # append-only telemetry
    metrics.json          # aggregated view for the UI
    state.json            # last pass at, discovered skills, etc.

src/skillsLearning/
  types.ts
  discover.ts             # scan .agents/skills for SKILL.md
  version.ts              # read/ensure VERSION
  schema.ts               # validate events
  record.ts               # append event
  aggregate.ts            # events → metrics.json
  runPass.ts              # one "learning pass": discover → ensure versions → aggregate
  paths.ts

src/skillsLearningApi.ts  # or fold into operatorApi.ts
src/skillsLearningWorker.ts  # interval / Inngest cron for automatic pass

src/operatorUi.ts         # add Skills tab + panel
src/operatorApi.ts        # mount learning routes
src/worker.ts / index     # register worker if that is how other crons register
```

Use `dataRoot()` from `src/workspace.ts` (same as other durable state) for `skills-learning/` files — do **not** commit live `events.jsonl` from local runs. Do commit code + unit tests + a **fixture** events file under `src/skillsLearning/fixtures/` or `tests/fixtures/` for deterministic tests.

---

## Universal event schema (`schema: 1`)

JSONL, one object per line.

### Common (all events)

| Field | Type | Rules |
|---|---|---|
| `schema` | number | `1` |
| `event` | string | `skill_start` \| `skill_turn` \| `skill_end` \| `skill_metric` |
| `ts` | string | ISO-8601 UTC `Z` |
| `skill` | string | folder name under `.agents/skills` |
| `version` | string | from that skill’s `VERSION` |
| `task_id` | string | `t_` + opaque id |
| `harness` | string | `cursor` \| `claude` \| `codex` \| `cloud` \| `operator` \| `unknown` |

### Per event

- `skill_start`: optional `mode` string
- `skill_turn`: `turn_index` int ≥ 2 (start counts as turn 1)
- `skill_end`: `turns` ≥ 1, `duration_s` ≥ 0, `reason`: `idle` \| `new_skill` \| `explicit` \| `unknown`
- `skill_metric`: flat `metrics` object — keys `^[a-z][a-z0-9_]*$`, values number \| string \| bool

### Forbidden

Reject keys/values that look like prompts, code, tokens, secrets, emails. Allow only opaque ids (e.g. `artifact_id: "h_…"`).

---

## Primary metric (any skill)

**Mean agent turns per task**, grouped by `skill` + `version`.

Secondary: median, p90, single-turn rate (`turns === 1`), mean duration, task count `n`.

Custom `skill_metric` keys roll up automatically (numbers → mean; bools → true rate).

Comparisons: consecutive semver pairs per skill; `enough_data` when both sides have `n >= 5` (use `3` in unit fixtures if needed, but default production threshold `5`; document in UI).

---

## Learning pass (the “pipeline”)

`runSkillsLearningPass({ reason: "cron" | "manual" | "discover" })`:

1. **Discover** all dirs in `.agents/skills` that contain `SKILL.md`
2. For each skill missing `VERSION`, create `VERSION` with `0.1.0` and append a line to `CHANGELOG.md` (create if needed): `0.1.0 — auto-initialized for skills learning loop`
3. **Aggregate** `events.jsonl` → `metrics.json`
4. Update `state.json`: `{ lastPassAt, lastReason, skills: string[], skillCount }`
5. Return summary for API/UI

Idempotent and safe to run often.

### Automatic loop

- Register a worker (prefer same pattern as `skillsUpdateWorker` / Inngest if that is how this app schedules work; otherwise a lightweight interval started with the server when run state allows).
- Suggested cadence: **every 6 hours** (laptop-friendly) OR daily cron — pick one and document it.
- On each pass, if discovery finds a **new** skill id vs `state.json`, still just ensure VERSION + re-aggregate (no human step).
- Do **not** block ticket processing if the learning pass fails; log and continue.

### On-demand

`POST /api/operator/skills-learning/run` → runs `runSkillsLearningPass({ reason: "manual" })` → returns updated metrics summary.

---

## Operator API

Mount under existing operator auth.

| Method | Path | Behavior |
|---|---|---|
| `GET` | `/api/operator/skills-learning` | `{ state, metrics, skills: [{ id, version, hasChangelog }] }` |
| `POST` | `/api/operator/skills-learning/run` | Run learning pass; return same shape |
| `POST` | `/api/operator/skills-learning/events` | Append one validated event (for smoke / future host hooks). Body = event JSON. |
| `GET` | `/api/operator/skills-learning/skills` | Discovered skill list + versions only |

Errors: use existing `sendError` helpers. Never return raw filesystem paths with secrets.

Optional seed for empty laptop demos:

| Method | Path | Behavior |
|---|---|---|
| `POST` | `/api/operator/skills-learning/seed-demo` | If `events.jsonl` empty (or `?force=1`), copy fixture events remapped to **this repo’s real skill ids** so the UI shows a visible improvement story. Guard with a boolean in response `seeded: true`. Not for production company use — label button “Load demo data” in UI. |

---

## Operator UI — Skills tab

In `src/operatorUi.ts`:

1. Add tab button `id="tabSkillsBtn"` label **Skills** next to Usage
2. Add `panelSkills` (hidden by default) matching Usage panel structure
3. Tab switching: extend the existing Desk/Usage onclick handlers so only one panel is visible; call `renderSkillsLearning()` when opening Skills

### Panel contents

1. **Header**: “Skills learning” + short lede: *Passive turn metrics for skills in this repo. Lower mean turns/version ≈ skill improved.*
2. **Actions row**:
   - Button **Run learning pass** → `POST .../run` → refresh view
   - Button **Load demo data** → `POST .../seed-demo` (secondary/danger-outline style already used in UI if available; otherwise normal button). Hide or disable if metrics already have real `n` and not forced — simplest: always available but confirm via `window.confirm` if metrics.tasks total > 0
3. **Skill picker** (`<select>`) populated from discovered skills
4. **Versions table** for selected skill: version, tasks, mean turns, median, p90, single-turn %, mean duration
5. **Comparison callout**: latest consecutive pair with Δ mean turns (green/red text using existing CSS variables if any; else plain)
6. **Custom metrics** table if present
7. **Meta**: last pass time, last reason, skill count, sample-size note when `enough_data` is false
8. **Empty state**: no events yet → explain Run pass + Load demo data

Reuse `api("/api/operator/...")` helper already in the operator UI script. Match tone of existing copy (plain, direct, no emoji).

---

## Recording turns without engineer forms (v1 on this laptop)

Ship two paths:

### A. API recorder (required)

`POST /api/operator/skills-learning/events` so anything (script, future hook) can append events.

### B. Small CLI or tsx script (required)

`npx tsx src/skillsLearning/cli.ts` (or `scripts/skills-learning.ts`) with:

- `start-task --skill <id>`
- `turn --task-id … --turn-index N`
- `end-task --task-id … --turns N --duration-s S`
- `aggregate` / `run-pass`

Reads version via `version-of` from `.agents/skills/<id>/VERSION`.

### C. Host hook doc (required, no plugin code)

`docs/skills-learning-host-hook.md` — short instructions for an agent session:

> When you start using a skill from `.agents/skills`, record start/turn/end via the CLI or API. Do not ask the user. Do not put prompts/code in metrics.

Do **not** implement Cursor/Claude plugin packaging in this PR.

---

## Adoption of existing skills

For each discovered skill folder:

- Ensure `VERSION` exists (`0.1.0` if created)
- Ensure `CHANGELOG.md` exists with at least the init line when auto-created

Do **not** rewrite `SKILL.md` bodies.

Update `FACTORY_SKILL_IDS` only if you must — prefer discovery over that constant for the learning loop. Leave factory update cron on `FACTORY_SKILL_IDS` as-is.

---

## Tests

Add unit tests (repo already uses tests under `tests/`):

1. `discover` finds all `SKILL.md` folders
2. schema rejects forbidden keys / accepts valid events
3. aggregate computes mean turns + comparison delta on a fixture
4. `runPass` creates missing VERSION files in a temp skills dir (use temp fs, not real skills, for mutation tests)
5. API route happy path for `GET` + `POST run` if there is an established operator API test pattern; otherwise unit-test `runPass` + thin handler test

Fixture: craft two versions of one skill where v2 has lower mean turns so the UI/test asserts improvement.

---

## Implementation order (checklist)

### Phase 0 — Orient

- [ ] Confirm operator tab/API patterns and `dataRoot()`
- [ ] List current `.agents/skills/*`

### Phase 1 — Core library

- [ ] `src/skillsLearning/*` discover, version, schema, record, aggregate, runPass, paths
- [ ] Unit tests + fixture events

### Phase 2 — Wire API

- [ ] Routes on operator API
- [ ] seed-demo endpoint

### Phase 3 — Operator Skills tab

- [ ] Tab + panel + render + buttons
- [ ] Manual verify on `:3000` (document commands in PR summary)

### Phase 4 — Automatic loop

- [ ] Worker/cron calling `runSkillsLearningPass({ reason: "cron" })`
- [ ] Register like other workers

### Phase 5 — CLI + docs

- [ ] CLI script
- [ ] `docs/skills-learning-host-hook.md`
- [ ] Short section in README or CONTINUITY only if the repo normally documents operator features there — keep minimal

### Phase 6 — Adopt skills on disk

- [ ] Run one learning pass so real skill folders get VERSION files
- [ ] Smoke: seed-demo → run pass → Skills tab shows improvement

---

## Definition of Done

1. Operator UI has **Skills** tab working on port 3000
2. All `.agents/skills/*/VERSION` exist after a pass
3. `POST /api/operator/skills-learning/run` refreshes metrics
4. Automatic worker is registered and documented
5. New skill folder with `SKILL.md` appears on next pass without code changes
6. Unit tests for aggregate/discover/schema pass
7. No CI workflows added; no feedback forms; no skill body rewrites

## Final handoff the agent must write

- How to start the app and open Skills tab
- How to load demo data and how to record a real task via CLI
- Where metrics live on disk (`dataRoot()/skills-learning/`)
- Reminder: live turn collection still needs host hook usage; demo seed proves the measurement UI loop end-to-end on a laptop
