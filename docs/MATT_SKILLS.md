# Matt Pocock skills (factory)

Source: [mattpocock/skills](https://github.com/mattpocock/skills). Locked in [skills-lock.json](../skills-lock.json). Playbooks live under `.agents/skills/`.

## Installed (only these)

| Skill folder | Role in the factory |
|---|---|
| `grill-me` / `grilling` | When Jev says product fog → **multi-round** grill over Telegram until frontier empty |
| `wayfinder` | When delivery is **stacked** → decision map before coding layers |
| `matt-pocock-code-review` | **Coder** runs Spec+Standards before opening the PR (you stay out). **Manager defense** uses the same axes before ready |
| `improve-codebase-architecture` | Installed for **UC3** — not in the UC1 job loop yet |

`code-review` is renamed to **`matt-pocock-code-review`** so it does not clash with Cursor’s built-in review.

## Gates (only when needed)

- Clear / trivial ticket → skip grill  
- Single PR → skip wayfinder  
- Light/docs verify band → shorter coder self-check; heavy → full Matt review loop inside the coder  

## Updates (you do not run this)

Inngest cron `skills-update-check` (~monthly) + ~60-day interval guard calls `npx skills check` on this subset. If updates look available, **NotifierPort** pings you with a bump brief. Factory-owned — not a calendar chore.

## Related code

- `src/mattGrilling.ts` · `src/mattWayfinder.ts` · `src/skillPlaybooks.ts`  
- `src/defenseReview.ts` · `src/verifyContract.ts` · `src/cloudAgentsCoder.ts`  
- `src/skillsUpdate.ts` · `src/skillsUpdateWorker.ts`  
