/**
 * Coder model catalog — the menu Judge picks from for each ticket.
 * Cursor's /v1/models returns ids and names only, so the role, strengths and
 * relative cost live here. Cost tiers are our estimates; the self-improvement
 * loop should tune them from metered spend per model.
 */
import type { CoderModelBand } from "./judge.ts";
import type { CloudAgentModel } from "./cloudAgentCoderModels.ts";

export type CoderModelOption = {
  modelId: string;
  band: CoderModelBand;
  /** 1 = cheapest … 5 = most expensive (relative, per agent minute). */
  costTier: 1 | 2 | 3 | 4 | 5;
  /** What Judge reads when deciding. */
  bestFor: string;
};

type Profile = Omit<CoderModelOption, "modelId"> & { match: RegExp };

/** Ordered by preference within a role; first match per profile wins. */
const PROFILES: Profile[] = [
  {
    match: /^composer-/,
    band: "cheap",
    costTier: 1,
    bestFor:
      "Cursor's own coding model. Well-specified edits in a known area: small features, bug fixes with a clear repro, CI/lint fixes, PR body or test touch-ups. Fast and cheapest per run.",
  },
  {
    match: /^gemini-[\d.]+-flash$/,
    band: "cheap",
    costTier: 1,
    bestFor:
      "Very cheap with a large context window. Broad but shallow changes across many files (renames, config sweeps, docs, copy), or reading a big codebase to make a small change.",
  },
  {
    match: /^claude-sonnet-/,
    band: "standard",
    costTier: 3,
    bestFor:
      "Strong all-round coder. Multi-file features, frontend/UI work matching an existing design system, careful refactors with tests. Good when the ticket needs judgment but is not architectural.",
  },
  {
    match: /^gpt-[\d.]+-codex$/,
    band: "standard",
    costTier: 3,
    bestFor:
      "Coding-tuned GPT. Backend logic, algorithms, data handling, writing thorough tests, tricky debugging where the cause is not obvious.",
  },
  {
    match: /^claude-opus-/,
    band: "strong",
    costTier: 5,
    bestFor:
      "Outside the Cursor subscription: every minute is extra on-demand spend, not included usage. Pick it only after Sonnet or Codex already failed on this ticket, or the change can lose or corrupt data. Not for a first attempt.",
  },
];

/**
 * Shortlist one model per profile from what this Cursor account offers
 * (API order = newest first), plus any operator-pinned band models.
 */
export function buildCoderModelCatalog(input: {
  models: CloudAgentModel[];
  pinned?: Partial<Record<CoderModelBand, string>>;
}): CoderModelOption[] {
  const out: CoderModelOption[] = [];
  for (const profile of PROFILES) {
    const hit = input.models.find((m) => profile.match.test(m.id));
    if (hit && !out.some((o) => o.modelId === hit.id)) {
      const { match: _match, ...rest } = profile;
      out.push({ modelId: hit.id, ...rest });
    }
  }
  for (const [band, modelId] of Object.entries(input.pinned ?? {}) as Array<
    [CoderModelBand, string | undefined]
  >) {
    if (!modelId?.trim() || out.some((o) => o.modelId === modelId)) continue;
    out.push({
      modelId,
      band,
      costTier: band === "cheap" ? 1 : band === "standard" ? 3 : 5,
      bestFor: `Operator-pinned ${band} model.`,
    });
  }
  return out;
}

/** Stable choice key for Judge (model ids contain dots and dashes). */
export function catalogChoiceKey(modelId: string): string {
  return `m_${modelId.replace(/[^a-z0-9]+/gi, "_")}`;
}
