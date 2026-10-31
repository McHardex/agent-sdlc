/**
 * Jev — judgment plug (rules stand-in today; real Jev AI later).
 * Owns classify + whether to interrupt the human.
 * Route ping/digest decisions through here instead of scattering them in runJob.
 */
import type { Classification, ClassifierPort, Priority } from "./ports.ts";

export type NotifyAction = "now" | "digest" | "silent";

export type OutcomeKind =
  | "pr_opened"
  | "needs_you"
  | "review_addressed"
  | "ignored_noise"
  | "paused_budget"
  | "queued"
  | "other";

export type JevPort = ClassifierPort & {
  /** Should we interrupt the human for this outcome? */
  shouldNotify: (input: {
    outcome: OutcomeKind;
    priority?: Priority;
  }) => Promise<NotifyAction>;
};

/**
 * Rules stand-in for Jev: interrupt on PR-ready, needs-you, and review follow-ups.
 * Budget / queue / noise stay quiet (briefing covers the rest).
 */
export function createRulesJev(): JevPort {
  return {
    async classify({ text }): Promise<Classification> {
      // Strip URLs so Figma/query strings do not look like human questions.
      const withoutUrls = text.replace(/https?:\/\/\S+/gi, "");
      const lower = withoutUrls.toLowerCase();
      if (lower.includes("?")) {
        return { label: "needs_you", priority: "P0", confidence: 0.85 };
      }
      if (lower.includes("nit:") || lower.includes("lgtm")) {
        return { label: "noise", priority: "P2", confidence: 0.8 };
      }
      return { label: "ready_to_code", priority: "P1", confidence: 0.9 };
    },

    async shouldNotify({ outcome }) {
      if (
        outcome === "pr_opened" ||
        outcome === "needs_you" ||
        outcome === "review_addressed"
      ) {
        return "now";
      }
      if (outcome === "ignored_noise" || outcome === "paused_budget") {
        return "silent";
      }
      if (outcome === "queued") return "digest";
      return "silent";
    },
  };
}

export const jev = createRulesJev();
