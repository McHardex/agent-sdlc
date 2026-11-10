import { writeFileSync } from "node:fs";

const GROUPS = [
  ["you", "You open"],
  ["apps", "A · Applications"],
  ["routines", "R · Routines"],
  ["walk", "Inside ticket-run"],
  ["skills", "S · Skills"],
  ["memory", "M · Memory"],
  ["building", "The building"],
  ["chat", "Chat brain"],
];

const NODES = [
  ["desk", "you", "Desk", "src/operatorUi.ts", "Desk shows tickets in flight, and Start, Pause, Stop, and Archive."],
  ["usage", "you", "Usage", "src/usageReport.ts", "Usage shows where money and time went. The scoreboard reads the journal."],
  ["improvements", "you", "Improvements", "src/proposals.ts", "Suggested fixes. You choose. Nothing is sent until you act."],
  ["trends", "you", "Trends", "src/radar.ts", "Friday reading pile. A piece is listed only after it is checked."],
  ["skills", "you", "Skills tab", "src/skillProof.ts", "One row per ticket: the skill text that was loaded, and whether the point happened."],
  ["auth", "you", "Operator auth", "src/operatorAuth.ts", "Loopback is open. Any other host needs the operator token."],
  ["tracker", "apps", "TrackerPort", "src/githubTracker.ts", "Finds tickets. GitHub looks for Issues wearing the agent label."],
  ["jira", "apps", "Jira tracker", "src/jiraTracker.ts", "Optional tracker. Runs only when that workspace is set to Jira."],
  ["judge", "apps", "Judge", "src/judge.ts", "Stands at the door. Code it, ask you, or ignore it. Today that is TypeSafe."],
  ["manager", "apps", "Manager LLM", "src/managerLlm.ts", "Cursor local Ask, tools off. Loads this file as a read-only project rule before each ask. Grill, Wayfinder, quality gate, and structured plans. Default model id composer-2.5."],
  ["coder", "apps", "Cloud Agent Coder", "src/cloudAgentCoder.ts", "Hosted coder who writes the code and opens the pull request."],
  ["notifier", "apps", "NotifierPort", "src/notifier.ts", "The mouth. One plug: Telegram, Slack, a webhook, or this computer."],
  ["telegramOut", "apps", "Telegram notifier", "src/telegramNotifier.ts", "Sends the pings. A suggested fix is not one of them."],
  ["slack", "apps", "Slack notifier", "src/slackNotifier.ts", "Same pings over Slack. OAuth channel pick is later."],
  ["hookNotify", "apps", "Webhook notifier", "src/webhookNotifier.ts", "Posts the ping to a URL. notifySink writes last-notify.json when proving a ping."],
  ["ci", "apps", "CiPort", "src/ci.ts", "Watches GitHub checks. A PR is not ready until they pass, unless the profile skips them."],
  ["voice", "apps", "Voice STT", "src/voiceStt.ts", "Turns a Telegram voice note into words. Optional. Today that is Gemini."],
  ["mcp", "apps", "MCPs", "src/cloudAgentCoder.ts", "Tools on the coder's own desk. This app does not configure them."],
  ["intake", "routines", "ticket-intake", "src/ticketIntakeWorker.ts", "Every 4 hours, picks up tickets wearing the agent label. Skips unless run state is running."],
  ["webhook", "routines", "GitHub webhook", "src/githubWebhook.ts", "Doorbell for a new labeled issue or a review. Poll is the backup."],
  ["telegram", "routines", "Telegram inbox", "src/telegramInbox.ts", "Reads buttons, typed answers, and voice notes. Offset lives in telegram-offset.json."],
  ["reply", "routines", "Human reply", "src/processHumanReply.ts", "Entry for a human message. Local facts, then a local yes, then the manager loop, then Judge only if still needed."],
  ["briefChat", "routines", "Brief chat", "src/briefChatUnderstand.ts", "Older free-text classifier. Tests still use it. Production chat goes through manager-desk first."],
  ["ticket-run", "routines", "ticket-run", "src/runJob.ts", "One ticket from the door to a pull request. Order: dedupe, budget, classify, orient, grill, seat, coder, readiness, CI, notify, drain."],
  ["pr-review", "routines", "pr-review", "src/processReview.ts", "Hears a human comment on a pull request and can send the coder back."],
  ["review-watch", "routines", "review-watch", "src/reviewWatchWorker.ts", "Every 5 minutes: open PRs, match to tickets, meter spend, clear stale jobs, prune agents."],
  ["briefing", "routines", "morning-briefing", "src/briefingWorker.ts", "Weekday note at 08:00 UTC. Does not ask you to approve a skill change."],
  ["health", "routines", "health-check", "src/healthWorker.ts", "03:00 UTC. Vitest, stacked-PR smoke, stuck jobs, Telegram. Production may open a canary."],
  ["improve", "routines", "improvement-cycle", "src/improvementWorker.ts", "04:00 UTC. At most five open cards. A dismissed card stays dismissed. Does not write code."],
  ["radar", "routines", "radar-read", "src/radarWorker.ts", "Friday 07:00 UTC. A failed feed does not wipe the list. No issue. No Telegram."],
  ["meeting", "routines", "meetingIntake", "src/meetingIntake.ts", "Can turn a meeting into tickets. Not on a clock. Do not wire it in passing."],
  ["orient", "walk", "Orient", "src/ticketOrient.ts", "Plain-English brief when Judge says the ticket needs one. Settled marker skips it."],
  ["seat", "walk", "Cloud Agent seat", "src/cloudAgentSeatLock.ts", "Only so many tickets may code at once. Workspace maxCloudAgentSeats, default 3, max 5."],
  ["budgetGuard", "walk", "Budget guard", "src/budget.ts", "Wallet check before coding. Default 5 USD a day and 100 USD a month. A chat waiver lasts until end of UTC day."],
  ["cap", "walk", "Agent cap", "src/cloudAgentLedger.ts", "One ticket may not start endless coders. Hard max 2 a day. You can waive it."],
  ["scheduler", "walk", "Scheduler", "src/scheduler.ts", "Holds a ticket when a related one is already running."],
  ["verify", "walk", "Verify band", "src/verifyContract.ts", "Light or heavy. Heavy must run matt-pocock-code-review before the PR opens. Light and Judge P2 skip."],
  ["stacked", "walk", "Stacked PRs", "src/stackedPrs.ts", "Breaks one ticket into ordered pull requests that land in sequence."],
  ["planner", "walk", "Stacked planner", "src/stackedPrPlanner.ts", "Asks Manager LLM for the ordered map of pull requests."],
  ["promote", "walk", "Promote stacked", "src/promoteStackedPrs.ts", "Advances the next layer when the one below is green."],
  ["ready", "walk", "PR Readiness Check", "src/prReadinessCheck.ts", "Asks for a real pull request, acceptance criteria, and a Verification section."],
  ["follow", "walk", "postPrAutomatedCap", "src/postPrAutomatedCap.ts", "Counts automated coder follow-ups. Three per pull request. You can still steer by hand."],
  ["attention", "walk", "Attention router", "src/attentionRouter.ts", "Chooses now, digest, or silent, with a reason."],
  ["stale", "walk", "Stale jobs", "src/staleJobs.ts", "Cleared on the review-watch walk so a stuck ticket does not sit forever."],
  ["prune", "walk", "Prune agents", "src/cloudAgentPrune.ts", "Drops finished Cloud Agents from the ledger on the same walk."],
  ["grill", "skills", "Grill", ".agents/skills/grilling/SKILL.md", "Relentless interview. Foggy tickets stop. Clear tickets skip it."],
  ["wayfinder", "skills", "Wayfinder", ".agents/skills/wayfinder/SKILL.md", "Decision map before a stacked ticket starts coding."],
  ["review", "skills", "code-review", ".agents/skills/matt-pocock-code-review/SKILL.md", "Spec and Standards, once before the PR for heavy tickets and once after as the quality gate."],
  ["grillme", "skills", "grill-me", ".agents/skills/grill-me/SKILL.md", "Installed. The line does not run it. Grill uses the grilling playbook."],
  ["archskill", "skills", "Architecture skill", ".agents/skills/improve-codebase-architecture/SKILL.md", "Installed. Not on the line yet."],
  ["playbooks", "skills", "Skill playbooks", "src/skillPlaybooks.ts", "Loads the SKILL.md the factory actually runs, and keeps the old text so you can put it back."],
  ["jobs", "memory", "jobs.json", "src/memory.ts", "Append-only ticket rows. The latest row per ticket is the truth."],
  ["journal", "memory", "journal", "src/journal.ts", "Diary the night shift and chat recall read. No secrets."],
  ["budgetFile", "memory", "budget.json", "src/budget.ts", "Spend, plus a daily-cap waiver timestamp. Old runs are not backfilled."],
  ["ledger", "memory", "cloud-agent-ledger", "src/cloudAgentLedger.ts", "Which ticket started which coder, and which runs were already metered."],
  ["proposals", "memory", "proposals.json", "src/proposals.ts", "Improvement cards and your verdict."],
  ["radarFile", "memory", "radar.json", "src/radarState.ts", "Friday reads."],
  ["proof", "memory", "skill-proof.json", "src/skillProof.ts", "Each skill row: ticket, text, miss or held."],
  ["healthFile", "memory", "health.json", "src/healthState.ts", "Last nights of health-check."],
  ["digest", "memory", "digest.json", "src/digest.ts", "Notes waiting for the morning."],
  ["briefThread", "memory", "briefThread.json", "src/briefThread.ts", "Recent chat focus so a short yes binds to the ticket you were just on."],
  ["lastBrief", "memory", "lastBrief.json", "src/lastBrief.ts", "Last morning note."],
  ["reviewSeen", "memory", "review-seen.json", "src/reviewSeen.ts", "Review comments already handled."],
  ["stackedDir", "memory", "stacked-prs", "src/stackedPrs.ts", "Layer plan for a ticket."],
  ["config", "memory", "config.json", "src/workspace.ts", "This workspace: repos, alerts, and keys."],
  ["active", "memory", "active.json", "src/workspacePaths.ts", "Which workspace is on. One is active. runState is running, paused, or stopped."],
  ["runtime", "memory", "runtimeEnv", "src/workspacePaths.ts", "This laptop is dev, under .data/dev. Production is .data/production. They never share a drawer."],
  ["control", "building", "Control plane", "src/index.ts", "The process that stays on. People and clocks come to it. Operator UI and /api/inngest live here."],
  ["workspace", "building", "Workspace", "src/workspace.ts", "One outfit: repos, alerts, keys. Switching stops new work first."],
  ["plugs", "building", "Plugs", "src/plugs.ts", "Binds each port to today's adapter: GitHub or Jira, the notifier, Judge, CI, and the coder."],
  ["localFacts", "chat", "Local facts", "src/factorySchedule.ts", "Answers schedule, architecture, caps, seats, and model from this file plus live state. No model call."],
  ["localYes", "chat", "Local yes", "src/notifierChatHeuristics.ts", "Short yes or retry resumes only when one waiting product ticket is unambiguous."],
  ["managerDesk", "chat", "Manager desk", "src/managerDesk.ts", "Plans tools, runs them, then replies with what they returned. composer-2.5."],
  ["journalRecall", "chat", "Journal recall", "src/journalRecall.ts", "Pulls journal lines for yesterday, today, or a named repo. No model call."],
  ["acceptance", "chat", "Acceptance", "src/acceptance.ts", "Derives done-when from the ticket, including bullets under a Done when heading."],
];

const EDGES = [
  ["desk", "jobs"], ["desk", "intake"], ["desk", "ticket-run"], ["desk", "auth"], ["desk", "control"],
  ["usage", "budgetFile"], ["usage", "ledger"],
  ["improvements", "proposals"], ["improvements", "improve"],
  ["trends", "radarFile"], ["trends", "radar"],
  ["skills", "proof"], ["skills", "playbooks"], ["skills", "wayfinder"], ["skills", "review"], ["skills", "improve"],
  ["auth", "control"],
  ["tracker", "intake"], ["jira", "intake"],
  ["judge", "ticket-run"], ["judge", "manager"], ["judge", "reply"],
  ["coder", "ticket-run"], ["coder", "mcp"], ["coder", "seat"], ["coder", "budgetGuard"], ["coder", "cap"], ["coder", "pr-review"], ["coder", "follow"],
  ["notifier", "ticket-run"], ["notifier", "briefing"], ["notifier", "attention"], ["notifier", "grill"], ["notifier", "telegram"],
  ["telegramOut", "notifier"], ["slack", "notifier"], ["hookNotify", "notifier"],
  ["ci", "ready"], ["ci", "ticket-run"], ["ci", "promote"],
  ["voice", "telegram"],
  ["manager", "grill"], ["manager", "wayfinder"], ["manager", "review"], ["manager", "briefChat"], ["manager", "planner"], ["manager", "managerDesk"],
  ["intake", "ticket-run"], ["intake", "webhook"],
  ["webhook", "pr-review"], ["webhook", "ticket-run"],
  ["telegram", "reply"], ["telegram", "voice"],
  ["reply", "ticket-run"], ["reply", "localFacts"], ["reply", "localYes"], ["reply", "managerDesk"], ["reply", "briefChat"],
  ["briefChat", "briefing"], ["briefChat", "briefThread"],
  ["managerDesk", "journalRecall"], ["managerDesk", "jobs"], ["managerDesk", "budgetFile"],
  ["journalRecall", "journal"],
  ["localFacts", "control"],
  ["localYes", "jobs"], ["localYes", "briefThread"],
  ["ticket-run", "orient"], ["ticket-run", "grill"], ["ticket-run", "wayfinder"], ["ticket-run", "seat"],
  ["ticket-run", "budgetGuard"], ["ticket-run", "cap"], ["ticket-run", "scheduler"], ["ticket-run", "verify"],
  ["ticket-run", "review"], ["ticket-run", "stacked"], ["ticket-run", "ready"], ["ticket-run", "jobs"], ["ticket-run", "acceptance"],
  ["pr-review", "follow"], ["pr-review", "reviewSeen"],
  ["review-watch", "pr-review"], ["review-watch", "budgetFile"], ["review-watch", "stale"], ["review-watch", "prune"], ["review-watch", "jobs"],
  ["briefing", "digest"], ["briefing", "attention"], ["briefing", "lastBrief"], ["briefing", "briefThread"], ["briefing", "journal"],
  ["health", "healthFile"], ["health", "improve"],
  ["improve", "proposals"], ["improve", "journal"], ["improve", "proof"],
  ["radar", "radarFile"],
  ["meeting", "control"],
  ["orient", "judge"],
  ["seat", "scheduler"],
  ["budgetGuard", "budgetFile"],
  ["cap", "ledger"],
  ["verify", "review"],
  ["stacked", "planner"], ["stacked", "promote"], ["stacked", "wayfinder"], ["stacked", "stackedDir"],
  ["ready", "follow"], ["ready", "acceptance"],
  ["attention", "digest"],
  ["stale", "jobs"],
  ["prune", "ledger"],
  ["grill", "playbooks"], ["wayfinder", "playbooks"], ["review", "playbooks"],
  ["wayfinder", "proof"], ["review", "proof"],
  ["grillme", "playbooks"], ["archskill", "playbooks"],
  ["runtime", "control"], ["runtime", "jobs"],
  ["workspace", "config"], ["workspace", "active"], ["workspace", "control"],
  ["plugs", "tracker"], ["plugs", "jira"], ["plugs", "judge"], ["plugs", "notifier"], ["plugs", "ci"], ["plugs", "coder"],
  ["control", "workspace"], ["control", "plugs"],
  ["control", "intake"], ["control", "webhook"], ["control", "telegram"], ["control", "reply"],
  ["control", "briefChat"], ["control", "ticket-run"], ["control", "pr-review"], ["control", "review-watch"],
  ["control", "briefing"], ["control", "health"], ["control", "improve"], ["control", "radar"], ["control", "meeting"],
  ["control", "desk"], ["control", "usage"], ["control", "improvements"], ["control", "trends"], ["control", "skills"],
];

const byId = Object.fromEntries(NODES.map((n) => [n[0], n]));
const talks = {};
for (const [a, b] of EDGES) {
  (talks[a] ||= new Set()).add(b);
  (talks[b] ||= new Set()).add(a);
}
for (const id of Object.keys(byId)) {
  if (!talks[id]) throw new Error(`isolated ${id}`);
}
for (const id of Object.keys(talks)) {
  if (!byId[id]) throw new Error(`edge to missing ${id}`);
}

let graph = "The manager model is given this file before it answers. Start at `reply`, `ticket-run`, or `control`. Each line is `id (file) → ids it touches`. Follow those ids. Do not invent an id.\n\n";
graph += "```mermaid\nflowchart LR\n  telegram --> reply\n  reply --> localFacts\n  reply --> localYes\n  reply --> managerDesk\n  reply --> judge\n  managerDesk --> ticketRun[ticket-run]\n  ticketRun --> budgetGuard\n  ticketRun --> grill\n  ticketRun --> coder\n  coder --> ready\n  reviewWatch[review-watch] --> coder\n```\n\n";
for (const [gid, title] of GROUPS) {
  graph += `### ${title}\n\n`;
  for (const n of NODES.filter((row) => row[1] === gid)) {
    const file = n[3].split("/").pop().replace(/\.ts$/, "");
    const to = [...talks[n[0]]].sort().join(", ");
    graph += `- \`${n[0]}\` (${file}) → ${to}\n`;
  }
  graph += "\n";
}

const doc = `# Agent SDLC

Read this before changing the factory. It is the map of the brain: every piece and who it touches. Architecture questions are answered from this file, not from a model.

Clocks are owned by \`src/factorySchedule.ts\`. The Schedule section cites those same cron strings.

## Brain

The notifier is the manager you carry. It administers the factory. It does not edit this repository.

Walk a message in this order. Stop at the first step that can answer:

1. \`localFacts\` reads this file plus live run state, spend, seats, and jobs. No model.
2. \`localYes\` resumes coding when one Grill, Decision, Orient, or Wayfinder is unambiguous. No Judge.
3. \`managerDesk\` plans tools, runs them, then says what they returned. Before that plan — and before Grill, Wayfinder, and the quality gate — the manager model loads this whole file as a read-only project rule. Model \`composer-2.5\` unless \`MANAGER_LLM_MODEL\` is set.
4. \`judge\` only when a short answer could belong to more than one open product wait. It receives job and journal memory.

Manager tools: set run state, waive the daily cap, intake, pickup, prioritize, sync or close or comment on a PR, orient, unarchive, steer an existing Cloud Agent, recall the journal. It cannot merge a PR.

To go anywhere else, open ## Graph and follow \`talks to\`.

## Schedule

Times are UTC. Cron strings match \`src/factorySchedule.ts\`.

| When | Cron | What |
| --- | --- | --- |
| Every 5 minutes, including overnight | \`*/5 * * * *\` | Review watch: PR comments and conflicts, stale jobs, merged-PR reconcile, memory compact, Cloud Agent prune, spend meter |
| Every 4 hours, including overnight | \`0 */4 * * *\` | Safety-net ticket intake. Skips unless the factory run state is running |
| 03:00 every day | \`0 3 * * *\` | Nightly health check. Live canary only in production, or when \`AGENT_SDLC_HEALTH_LIVE=1\` |
| 04:00 every day | \`0 4 * * *\` | Improvement cycle. Writes proposals. Does not write code |
| Friday 07:00 | \`0 7 * * 5\` | Radar trend read. No Telegram message |
| Weekdays 08:00 | \`0 8 * * 1-5\` | Morning digest on Telegram |

Overnight means the 03:00 health check, the 04:00 improvement cycle, and the Friday 07:00 radar read, while review watch and intake keep their usual cadence. New coding still requires run state \`running\` and room under the daily cap.

## Model use

Spend a model call only when local memory cannot decide. The manager model loads this file before every ask.

| Question or action | Who answers |
| --- | --- |
| Schedule, architecture, caps, seats | This file and workspace settings |
| One obvious yes or retry | Local job memory, then the coder |
| Two open decisions and an unnamed yes | Judge, with job and journal memory attached |
| Admin (start, pickup, waive, sync a PR) | Manager loop, then the tool result |
| Writing the product code | Cloud Agent, not the notifier |

Default manager model id is \`composer-2.5\`. There is no separate \`composer-2.5-fast\` id on the Cloud Agents list.

## Boundaries

The notifier does not change source code. It does not merge pull requests. Product gates (Grill, Orient, Wayfinder, Decision) are not skipped by a chatty reply. Secrets stay out of the journal and out of Telegram.

## Graph

${graph}`;

writeFileSync(new URL("../AGENTS.md", import.meta.url), doc);
console.log("nodes", NODES.length, "edges", EDGES.length, "chars", doc.length);
