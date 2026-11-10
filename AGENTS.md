# Agent SDLC

Read this before changing the factory. It is the map of the brain: every piece and who it touches. Architecture questions are answered from this file, not from a model.

Clocks are owned by `src/factorySchedule.ts`. The Schedule section cites those same cron strings.

## Brain

The notifier is the manager you carry. It administers the factory. It does not edit this repository.

Walk a message in this order. Stop at the first step that can answer:

1. `localFacts` reads this file plus live run state, spend, seats, and jobs. No model.
2. `localYes` resumes coding when one Grill, Decision, Orient, or Wayfinder is unambiguous. No Judge.
3. `managerDesk` plans tools, runs them, then says what they returned. Before that plan — and before Grill, Wayfinder, and the quality gate — the manager model loads this whole file as a read-only project rule. Model `composer-2.5` unless `MANAGER_LLM_MODEL` is set.
4. `judge` only when a short answer could belong to more than one open product wait. It receives job and journal memory.

Manager tools: set run state, waive the daily cap, intake, pickup, prioritize, sync or close or comment on a PR, orient, unarchive, steer an existing Cloud Agent, recall the journal. It cannot merge a PR.

To go anywhere else, open ## Graph and follow `talks to`.

## Schedule

Times are UTC. Cron strings match `src/factorySchedule.ts`.

| When | Cron | What |
| --- | --- | --- |
| Every 5 minutes, including overnight | `*/5 * * * *` | Review watch: PR comments and conflicts, stale jobs, merged-PR reconcile, memory compact, Cloud Agent prune, spend meter |
| Every 4 hours, including overnight | `0 */4 * * *` | Safety-net ticket intake. Skips unless the factory run state is running |
| 03:00 every day | `0 3 * * *` | Nightly health check. Live canary only in production, or when `AGENT_SDLC_HEALTH_LIVE=1` |
| 04:00 every day | `0 4 * * *` | Improvement cycle. Writes proposals. Does not write code |
| Friday 07:00 | `0 7 * * 5` | Radar trend read. No Telegram message |
| Weekdays 08:00 | `0 8 * * 1-5` | Morning digest on Telegram |

Overnight means the 03:00 health check, the 04:00 improvement cycle, and the Friday 07:00 radar read, while review watch and intake keep their usual cadence. New coding still requires run state `running` and room under the daily cap.

## Model use

Spend a model call only when local memory cannot decide. The manager model loads this file before every ask.

| Question or action | Who answers |
| --- | --- |
| Schedule, architecture, caps, seats | This file and workspace settings |
| One obvious yes or retry | Local job memory, then the coder |
| Two open decisions and an unnamed yes | Judge, with job and journal memory attached |
| Admin (start, pickup, waive, sync a PR) | Manager loop, then the tool result |
| Writing the product code | Cloud Agent, not the notifier |

Default manager model id is `composer-2.5`. There is no separate `composer-2.5-fast` id on the Cloud Agents list.

## Boundaries

The notifier does not change source code. It does not merge pull requests. Product gates (Grill, Orient, Wayfinder, Decision) are not skipped by a chatty reply. Secrets stay out of the journal and out of Telegram.

## Graph

The manager model is given this file before it answers. Start at `reply`, `ticket-run`, or `control`. Each line is `id (file) → ids it touches`. Follow those ids. Do not invent an id.

```mermaid
flowchart LR
  telegram --> reply
  reply --> localFacts
  reply --> localYes
  reply --> managerDesk
  reply --> judge
  managerDesk --> ticketRun[ticket-run]
  ticketRun --> budgetGuard
  ticketRun --> grill
  ticketRun --> coder
  coder --> ready
  reviewWatch[review-watch] --> coder
```

### You open

- `desk` (operatorUi) → auth, control, intake, jobs, ticket-run
- `usage` (usageReport) → budgetFile, control, ledger
- `improvements` (proposals) → control, improve, proposals
- `trends` (radar) → control, radar, radarFile
- `skills` (skillProof) → control, improve, playbooks, proof, review, wayfinder
- `auth` (operatorAuth) → control, desk

### A · Applications

- `tracker` (githubTracker) → intake, plugs
- `jira` (jiraTracker) → intake, plugs
- `judge` (judge) → manager, orient, plugs, reply, ticket-run
- `manager` (managerLlm) → briefChat, grill, judge, managerDesk, planner, review, wayfinder
- `coder` (cloudAgentCoder) → budgetGuard, cap, follow, mcp, plugs, pr-review, seat, ticket-run
- `notifier` (notifier) → attention, briefing, grill, hookNotify, plugs, slack, telegram, telegramOut, ticket-run
- `telegramOut` (telegramNotifier) → notifier
- `slack` (slackNotifier) → notifier
- `hookNotify` (webhookNotifier) → notifier
- `ci` (ci) → plugs, promote, ready, ticket-run
- `voice` (voiceStt) → telegram
- `mcp` (cloudAgentCoder) → coder

### R · Routines

- `intake` (ticketIntakeWorker) → control, desk, jira, ticket-run, tracker, webhook
- `webhook` (githubWebhook) → control, intake, pr-review, ticket-run
- `telegram` (telegramInbox) → control, notifier, reply, voice
- `reply` (processHumanReply) → briefChat, control, judge, localFacts, localYes, managerDesk, telegram, ticket-run
- `briefChat` (briefChatUnderstand) → briefThread, briefing, control, manager, reply
- `ticket-run` (runJob) → acceptance, budgetGuard, cap, ci, coder, control, desk, grill, intake, jobs, judge, notifier, orient, ready, reply, review, scheduler, seat, stacked, verify, wayfinder, webhook
- `pr-review` (processReview) → coder, control, follow, review-watch, reviewSeen, webhook
- `review-watch` (reviewWatchWorker) → budgetFile, control, jobs, pr-review, prune, stale
- `briefing` (briefingWorker) → attention, briefChat, briefThread, control, digest, journal, lastBrief, notifier
- `health` (healthWorker) → control, healthFile, improve
- `improve` (improvementWorker) → control, health, improvements, journal, proof, proposals, skills
- `radar` (radarWorker) → control, radarFile, trends
- `meeting` (meetingIntake) → control

### Inside ticket-run

- `orient` (ticketOrient) → judge, ticket-run
- `seat` (cloudAgentSeatLock) → coder, scheduler, ticket-run
- `budgetGuard` (budget) → budgetFile, coder, ticket-run
- `cap` (cloudAgentLedger) → coder, ledger, ticket-run
- `scheduler` (scheduler) → seat, ticket-run
- `verify` (verifyContract) → review, ticket-run
- `stacked` (stackedPrs) → planner, promote, stackedDir, ticket-run, wayfinder
- `planner` (stackedPrPlanner) → manager, stacked
- `promote` (promoteStackedPrs) → ci, stacked
- `ready` (prReadinessCheck) → acceptance, ci, follow, ticket-run
- `follow` (postPrAutomatedCap) → coder, pr-review, ready
- `attention` (attentionRouter) → briefing, digest, notifier
- `stale` (staleJobs) → jobs, review-watch
- `prune` (cloudAgentPrune) → ledger, review-watch

### S · Skills

- `grill` (SKILL.md) → manager, notifier, playbooks, ticket-run
- `wayfinder` (SKILL.md) → manager, playbooks, proof, skills, stacked, ticket-run
- `review` (SKILL.md) → manager, playbooks, proof, skills, ticket-run, verify
- `grillme` (SKILL.md) → playbooks
- `archskill` (SKILL.md) → playbooks
- `playbooks` (skillPlaybooks) → archskill, grill, grillme, review, skills, wayfinder

### M · Memory

- `jobs` (memory) → desk, localYes, managerDesk, review-watch, runtime, stale, ticket-run
- `journal` (journal) → briefing, improve, journalRecall
- `budgetFile` (budget) → budgetGuard, managerDesk, review-watch, usage
- `ledger` (cloudAgentLedger) → cap, prune, usage
- `proposals` (proposals) → improve, improvements
- `radarFile` (radarState) → radar, trends
- `proof` (skillProof) → improve, review, skills, wayfinder
- `healthFile` (healthState) → health
- `digest` (digest) → attention, briefing
- `briefThread` (briefThread) → briefChat, briefing, localYes
- `lastBrief` (lastBrief) → briefing
- `reviewSeen` (reviewSeen) → pr-review
- `stackedDir` (stackedPrs) → stacked
- `config` (workspace) → workspace
- `active` (workspacePaths) → workspace
- `runtime` (workspacePaths) → control, jobs

### The building

- `control` (index) → auth, briefChat, briefing, desk, health, improve, improvements, intake, localFacts, meeting, plugs, pr-review, radar, reply, review-watch, runtime, skills, telegram, ticket-run, trends, usage, webhook, workspace
- `workspace` (workspace) → active, config, control
- `plugs` (plugs) → ci, coder, control, jira, judge, notifier, tracker

### Chat brain

- `localFacts` (factorySchedule) → control, reply
- `localYes` (notifierChatHeuristics) → briefThread, jobs, reply
- `managerDesk` (managerDesk) → budgetFile, jobs, journalRecall, manager, reply
- `journalRecall` (journalRecall) → journal, managerDesk
- `acceptance` (acceptance) → ready, ticket-run

