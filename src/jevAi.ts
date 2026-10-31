/**
 * Real Jev (TypeSafe) behind JevPort via AI SDK experimental_decide.
 * Needs JEV_API_KEY (Vercel AI Gateway credential for Jev).
 */
import { experimental_decide as decide } from "ai";
import type { Classification } from "./ports.ts";
import type { JevPort, NotifyAction } from "./jev.ts";

type DecideFn = typeof decide;

const LABEL_CRITERIA = {
  ready_to_code:
    "Clear coding work the agent can implement without asking the human first",
  needs_you:
    "Needs a human decision, clarification, preference, or missing info before coding",
  noise:
    "Non-actionable (LGTM, thanks, nitpick) that should not trigger coding or a ping",
} as const;

const PRIORITY_CRITERIA = {
  P0: "Urgent — interrupt the human now",
  P1: "Normal work",
  P2: "Low signal — fine for a later digest",
} as const;

const NOTIFY_CRITERIA = {
  now: "Ping the human immediately",
  digest: "Hold for the morning briefing digest",
  silent: "Do not notify",
} as const;

/** The AI SDK gateway client still reads AI_GATEWAY_API_KEY. */
function applyJevApiKey(): void {
  const key = process.env.JEV_API_KEY?.trim();
  if (key) process.env.AI_GATEWAY_API_KEY = key;
}

export function createJevAi({
  decideImpl = decide,
  model = "typesafe-ai/jev",
}: {
  decideImpl?: DecideFn;
  model?: string;
} = {}): JevPort {
  return {
    async classify({ text }): Promise<Classification> {
      applyJevApiKey();
      const result = await decideImpl({
        model,
        state: text,
        questions: {
          label: {
            type: "choice",
            instructions:
              "How should an out-of-loop coding worker treat this ticket or review comment?",
            criteria: LABEL_CRITERIA,
          },
          priority: {
            type: "choice",
            instructions: "If we notify the human, how urgent is it?",
            criteria: PRIORITY_CRITERIA,
          },
        },
      });

      const label = result.answers.label.choice;
      const priority = result.answers.priority.choice;
      const confidence =
        result.answers.label.probabilities?.[label] ?? 0.7;

      return { label, priority, confidence };
    },

    async shouldNotify({ outcome, priority }) {
      applyJevApiKey();
      const result = await decideImpl({
        model,
        state: {
          outcome,
          priority: priority ?? null,
          policy:
            "PR ready and needs_you should usually ping now. Budget pauses and review noise usually stay silent. Queued work can wait for digest.",
        },
        questions: {
          action: {
            type: "choice",
            instructions:
              "Should the worker interrupt the human with a notification for this outcome?",
            criteria: NOTIFY_CRITERIA,
          },
        },
      });

      return result.answers.action.choice as NotifyAction;
    },
  };
}

/** True when JEV_API_KEY is set so we can call real Jev. */
export function canUseJevAi(): boolean {
  return Boolean(process.env.JEV_API_KEY?.trim());
}
