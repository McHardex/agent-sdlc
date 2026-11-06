# Matt Pocock skills (factory)

Source: [mattpocock/skills](https://github.com/mattpocock/skills). Locked in [skills-lock.json](../skills-lock.json). Playbooks live under `.agents/skills/`.

## Installed (only these)

| Skill folder | Role in the factory |
|---|---|
| `grilling` | **Grill** is a relentless interview that stress-tests a plan, decision, or idea (multi-round over Telegram until clear). Runtime uses the `grilling` playbook only (`src/mattGrilling.ts`). |
| `grill-me` | Installed sibling skill — not loaded by the factory loop today. |
| `wayfinder` | **Wayfinder** plans a large/foggy effort as a shared map of decision tickets, resolved one at a time until the way is clear (before **Stacked PRs** — ordered pull requests that land in sequence). |
| `matt-pocock-code-review` | **Two review layers** (same Spec+Standards axes). See below. |
| `improve-codebase-architecture` | Installed for **UC3** — not in the UC1 job loop yet |

`code-review` is renamed to **`matt-pocock-code-review`** so it does not clash with Cursor’s built-in review.

## matt-pocock-code-review — two layers

```text
Heavy / risky ticket (verify band = heavy):
  runJob appends formatVerifyBrief(heavy) → startTask
    → Cloud Agent implements
    → self-checks (tests / typecheck)
    → REQUIRED: matt-pocock-code-review on its own diff
        (Spec + Standards; playbook excerpt embedded in the brief)
    → fix findings → re-check → re-review until clean
    → fill ## Verification
    → open PR last (cannot declare done without it)
    → PR Readiness Check
    → post-PR Manager quality gate (Spec + Standards on PR diff; up to 3 review-fix rounds; each fix counts toward shared cap)  ← post-PR only
    → CiPort observe (fail → coder followUp; pending OK)
    → ready / NotifierPort

Light / docs ticket (verify band = light):
  runJob appends formatVerifyBrief(light) → startTask
    → Cloud Agent implements → short self-check → ## Verification → open PR
    → PR Readiness Check → post-PR Manager quality gate (lighter bar; capped rounds)
    → CiPort observe → ready / NotifierPort
  Pre-PR Matt phase: explicitly skipped (no Manager call either).
```

| Layer | Who | When | Gate |
|---|---|---|---|
| **Pre-PR in-agent** | **Cloud Agent Coder** only (no Manager LLM) | Before the PR opens | Heavy/risky only — `REQUIRED PHASE` in `formatVerifyBrief` (`verifyContract.ts`). Playbook embedded in the brief; agent runs the skill on its own diff. `runJob` appends the brief and logs `prePrMattRequired`. Opening the PR is the last step. Light/docs skip. |
| **Post-PR quality gate** | **Manager LLM** + Matt playbook | After PR Readiness Check; before CiPort + ready | Spec+Standards on PR diff via `runPostPrQualityGateWithFixes` (`runJob/postPrQualityGate.ts` → `runQualityGate`; max **3 review-fix rounds**, at most **2** automated coder fixes when rounds exhaust on findings). Fix follow-ups use `postPrCoderFollowUp` (shared cap). Then `CiPort` observe in `runJob.ts`. Separate from the in-agent loop. |

**Shared post-PR automated follow-up budget:** once a GitHub PR exists, at most **`MAX_POST_PR_AUTOMATED_FOLLOW_UPS` (3)** automated `coder.followUp` calls **per PR URL** across quality-gate fixes, review webhook follow-ups, brief-chat continue, and steer-fallback — counted in memory (`postPrAutomatedCap.ts`, `post-pr-auto:` rows). Pre-PR coding (in-agent Matt, steer on a branch without a PR URL) is **not** capped. PR Readiness / CI / conflict fix loops inside `runJob` still use the outer coder-attempt cap, not this counter. When the shared cap is exhausted → `needs_you` / notify; human **steer** on an active agent is uncapped.

**Hard rule:** pre-PR Matt is part of the coding effort itself. There is no Manager harness call and no `qualityGate` invocation before the PR opens.

## Verify band (Judge priority)

`pickVerifyBand` in `verifyContract.ts` chooses **light** vs **heavy**. **Judge P2** tickets are always **light** (no pre-PR Matt loop), even when the task mentions code paths.

## Gates (only when needed)

- Clear / trivial ticket → skip grill  
- Single PR → skip wayfinder  
- Light/docs verify band → skip before-open Matt pass (short self-check only); heavy → full Matt review loop inside the coder before open  

## Updates (you do not run this)

Inngest cron `skills-update-check` (~monthly) + ~60-day interval guard calls `npx skills check` on this subset. If updates look available, **NotifierPort** pings you with a bump brief. Factory-owned — not a calendar chore.

## Related code

- `src/mattGrilling.ts` · `src/mattWayfinder.ts` · `src/skillPlaybooks.ts`  
- `src/verifyContract.ts` (`formatVerifyBrief`, `requiresPrePrMattReview`) · `src/runJob.ts` (appends brief, logs `prePrMattRequired`) · `src/runJob/postPrQualityGate.ts` · `src/cloudAgentCoder.ts` (heavy: `autoCreatePR` off until Matt, then open-PR follow-up)  
- `src/postPrAutomatedCap.ts` · `src/qualityGate.ts` · `src/prReadinessCheck.ts` (shared post-PR follow-up cap + gate + CiPort in `runJob.ts`)  
- `src/skillsUpdate.ts` · `src/skillsUpdateWorker.ts`  
