---
artifact_contract: "ce-handoff/v1"
created_at: "2026-11-06T00:00:00Z"
title: "agent-sdlc control plane — current handoff"
summary: "UC1 factory on personal GitHub; Cloud Agent Coder is Cursor Cloud Agents; host on Oracle + Cloudflare"
keywords: ["cloud-agents", "uc1", "oracle", "cloudflare", "ports"]
cwd: "/Users/mchardex/Desktop/ideas/agent-sdlc"
resume_focus: "Finish HTTPS nameserver cutover if needed; wire Inngest Cloud + GitHub webhook to https://agent.sinmisola.nl; keep UC1 quality path"
repository: "McHardex/agent-sdlc"
---

# Handoff — current ground truth

## Intent
- Personal GitHub + personal Cursor; ports-first control plane.
- **Cloud Agent Coder** — the hosted Cursor Cloud Agent that opens the pull request (MCPs on the agent). Design tools are coder MCPs only — no DesignPort.
- UC2 meetings stay frozen.

## Done
- UC1 spine on personal repo (issue → PR → notify).
- E2B DIY coder **removed**; only Cloud Agent Coder behind `CloudAgentCoderPort`.
- Hosting path: Oracle Always Free + Cloudflare Tunnel — see [HOSTING.md](HOSTING.md).
- Workspace: `/Users/mchardex/Desktop/ideas/agent-sdlc` → `McHardex/agent-sdlc`.

## Skills (plain)
- **Grill** is a relentless interview that stress-tests a plan, decision, or idea.
- **Wayfinder** plans a large/foggy effort as a shared map of decision tickets, resolved one at a time until the way is clear.
- **matt-pocock-code-review** — two layers: (1) **pre-PR in-agent** Spec+Standards on the agent’s own diff (heavy/risky required phase; open PR last; light/docs and Judge **P2** skip); (2) **post-PR Manager quality gate** (same axes, fresh eyes).
- Details: [MATT_SKILLS.md](MATT_SKILLS.md)
- **Cloud Agent Coder** and **Manager LLM** share `CLOUD_AGENT_CODER_API_KEY` (today: Cursor).
- **Voice STT** (`VOICE_STT_API_KEY`, `voiceStt.ts`) — Telegram voice notes → text; today Google Gemini AI Studio.

## Delivery brakes (plain)
- **Ticket Intake** — pulls new labeled tickets into the worker so coding can start.
- **Cloud Agent Coder** — the hosted Cursor Cloud Agent that opens the pull request.
- **Cloud Agent seat** — a limited number of seats for Cloud Agents running at once, like chairs at a table.
- **Stacked PRs** — breaks one ticket into ordered pull requests that land in sequence.
- **PR Readiness Check** — checks that the PR is ready to call done: real URL, acceptance criteria, and Verification in the body.
- **Pre-PR Matt review** — for heavy/risky tickets, a required phase of the coding task: agent runs Spec+Standards, fixes until clean, then opens the PR (`verifyContract.ts` / coding brief). Light band, docs, and Judge **P2** skip it.
- **Post-PR quality gate** — Manager LLM + Matt playbook after the PR opens (`qualityGate.ts`); unchanged second layer.

## Authoritative reads
1. [CONTINUITY.md](CONTINUITY.md) — phase / next
2. [architecture-onion.html](architecture-onion.html) and [architecture-detailed.html](architecture-detailed.html) — who talks to whom
3. [HOSTING.md](HOSTING.md) — OCI + Cloudflare checklist
4. [MCP_AND_PLUGS.md](MCP_AND_PLUGS.md) — ports vs adapters
5. [HOW_TO_RUN.md](HOW_TO_RUN.md) — local run
6. `src/plugs.ts`, `src/runJob.ts`, `src/cloudAgentCoder.ts`

## Next
1. Confirm `https://agent.sinmisola.nl` after Cloudflare NS are Active.
2. Inngest Cloud sync + `INNGEST_EVENT_KEY` / `INNGEST_SIGNING_KEY` in production `.env` (no `INNGEST_DEV`); serve URL `https://agent.sinmisola.nl/api/inngest`.
3. GitHub webhook → `https://agent.sinmisola.nl/api/github/webhook`.
4. Later: Slack OAuth notify; Jira Automation push Ticket Intake.

## Do not retry
- Bringing back E2B or the old `agent.ts` LangGraph DIY loop.
- Figma REST in the control plane.
- Expanding UC2 before host + UC1 quality are solid.
- Calling the Manager LLM PR check “defense” — it is the **quality gate** (`src/qualityGate.ts`).
- Calling the TypeSafe judgment layer “Jev” in new docs — it is **Judge** (`JUDGE_API_KEY` only).
