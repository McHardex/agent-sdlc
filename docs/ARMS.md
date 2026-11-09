# ARMS — how the factory arms AI

Product name stays the same: **agent-sdlc** is still the software factory manager. **ARMS** is the grouping for what that manager owns when it gives AI hands.

Think of it as a thin agentic operating system: you set intent; ARMS keeps Applications, Routines, Memory, and Skills wired so Cloud Agent Coders can do work without you babysitting.

| Letter | Name | Plain meaning | In this repo today |
|---|---|---|---|
| **A** | **Applications** | What others call *tools* — ways the OS reaches the outside world | Ports + adapters: Tracker, Cloud Agent Coder, Notifier, CI, Judge, Manager LLM; MCPs on the coder host |
| **R** | **Routines** | Work that runs on a schedule or an event — active or passive | Inngest: `ticket-run`, `pr-review` (active); `ticket-intake`, `review-watch`, `morning-briefing`, `skills-update` (passive / cron) |
| **M** | **Memory** | Durable state so restarts do not lose the line | `MemoryPort` → `.data/` job rows, seats, digests, stacked-PR cache |
| **S** | **Skills** | Owners of context — playbooks that bring the right process to a moment | Grill, Wayfinder, matt-pocock-code-review (pre-PR + post-PR layers); architecture skill installed, not in the UC1 loop yet |

## Why this grouping

Ports-first still holds: vendors are adapters, not identity. ARMS sits one level up and answers a different question — *what kinds of things does an agentic OS need?*

- **Applications** are swappable hands (GitHub today, Jira/Slack later).
- **Routines** are the heartbeat (event workers vs polls/crons).
- **Memory** is what survives a reboot.
- **Skills** are context owners, not one-shot prompts — they decide *how* a foggy or heavy moment is handled.

## One ticket through ARMS

1. A **Routine** (`ticket-intake` or webhook) finds work via a Tracker **Application**.
2. **Memory** records the job; Judge (an **Application**) classifies.
3. A **Skill** may own the next stretch (Grill / Wayfinder) before coding.
4. An active **Routine** (`ticket-run`) claims a seat, calls Cloud Agent Coder (**Application**), and writes outcomes back to **Memory**.
5. Quality **Skills** / gates and Notifier (**Application**) close the loop with you.

Diagrams: [architecture-onion.html](./architecture-onion.html) · code path: [architecture-detailed.html](./architecture-detailed.html).  
Ports binding: [MCP_AND_PLUGS.md](./MCP_AND_PLUGS.md). Skills detail: [MATT_SKILLS.md](./MATT_SKILLS.md).
