---
artifact_contract: "ce-handoff/v1"
created_at: "2026-10-30T23:50:00Z"
title: "Personal Cursor Premium + personal sandbox move"
summary: "Leave company org blockers; Premium + personal GitHub; MCP-only Figma; next is personal repo + Cloud Agents"
keywords: ["cloud-agents", "personal-subscription", "figma-mcp", "uc1", "sandbox"]
cwd: "/Users/mchardex/Desktop/ideas/agent-sdlc"
resume_focus: "After personal Premium login + personal GitHub repo: move chat root, set TRACKER_REPO, prove Cloud Agents + Figma MCP, re-run UC1"
repository: "agent-sdlc"
---

# Handoff — personal Premium path

## User intent (user-stated)
- Recreate sandbox under **personal GitHub**, use **personal Cursor Premium**, drop company org as dependency.
- Design/tools via **coder MCPs only** (no control-plane Figma fields).
- Keep going UC1; UC2 frozen.

## What survives an account switch
- This chat is stored **locally on this Mac**, not on the Cursor account. Sign out → sign in as personal Premium on the **same machine / same Cursor install** keeps the chat openable.
- Do **not** launch with a different `--user-data-dir` or wipe `~/Library/Application Support/Cursor` if you want this thread.
- Durable backup of decisions: this file + `docs/CONTINUITY.md`.

## Done / ground truth
- UC1 spine proven on company sandbox (issue → PR → Fixes #N → comment → notify). Treat as proof of design, not ongoing dependency.
- No DesignPort / designFileKey — put links in the ticket; Cloud Agent MCPs do the rest.
- Coder still E2B-thin until Cloud Agents can see a personal repo.
- Workspace path today: `/Users/mchardex/Desktop/ideas/agent-sdlc` (may not be a git remote yet).

## Authoritative reads (in order)
1. `docs/CONTINUITY.md` — phase, next step, blockers
2. `docs/MCP_AND_PLUGS.md` — MCP-only design + port binding
3. `docs/HOW_TO_RUN.md` — env / run
4. `.env.example` — `TRACKER_REPO=YOUR_GITHUB_USER/agent-sdlc`
5. `src/plugs.ts`, `src/runJob.ts` — how plugs and coding brief are built

## Next path (sequential)
1. Cursor Settings → Account: confirm **personal Premium** (not company).
2. [cursor.com/dashboard](https://cursor.com/dashboard) → Integrations → Connect GitHub → Cursor App on **personal** user → grant the new repo.
3. Create private `YOUR_USER/agent-sdlc`, push this tree, open that clone.
4. Attach this chat to that folder (`move_agent_to_root`).
5. `.env`: `TRACKER_REPO` / `TRACKER_REPO_URL` → personal repo; `gh auth` as personal user.
6. Prove Cloud Agents on that repo; enable Figma MCP on [cursor.com/agents](https://cursor.com/agents).
7. Re-prove UC1 E2E on personal plugs; then swap CoderPort E2B → Cloud Agents.

## Rejected / do not retry
- Waiting on HousingAnywhere org GitHub App for Cloud Agents.
- Figma REST pre-fetch in the control plane.
- Expanding UC2/meetings before Cloud Agents + MCP path is live.

## Blockers until personal repo lands
- No personal remote yet; company `housinganywhere/agent-sdlc-sandbox` is abandoned for Cloud Agents.
