/**
 * Real Jev (TypeSafe) behind JevPort.
 * Auth: JEV_API_KEY from the TypeSafe console → POST https://api.typesafe.ai/v1/systemone
 * (Not Vercel AI Gateway — that is a different key.)
 */
import type { Classification, Priority } from "./ports.ts";
import type { JevPort, NotifyAction, OutcomeKind } from "./jev.ts";

const TYPESAFE_URL = "https://api.typesafe.ai/v1/systemone";
const DEFAULT_MODEL = "jev-latest";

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

type ChoiceQuestion = {
  type: "choice";
  instructions: string;
  criteria: Record<string, string>;
};

type ChoiceAnswer = {
  type: "choice";
  choice: string;
  confidence?: number;
  probabilities?: Record<string, number>;
};

type SystemOneResponse = {
  model?: string;
  answers: Record<string, ChoiceAnswer>;
};

export type SystemOneFn = (input: {
  state: unknown;
  questions: Record<string, ChoiceQuestion>;
  model?: string;
}) => Promise<SystemOneResponse>;

function requireJevApiKey(): string {
  const key = process.env.JEV_API_KEY?.trim();
  if (!key) {
    throw new Error("JEV_API_KEY is required for real Jev (TypeSafe console key)");
  }
  return key;
}

async function callTypeSafeSystemOne({
  state,
  questions,
  model = DEFAULT_MODEL,
  fetchImpl = fetch,
}: {
  state: unknown;
  questions: Record<string, ChoiceQuestion>;
  model?: string;
  fetchImpl?: typeof fetch;
}): Promise<SystemOneResponse> {
  const res = await fetchImpl(TYPESAFE_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${requireJevApiKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ model, state, questions }),
  });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 400);
    throw new Error(`TypeSafe Jev ${res.status}: ${body}`);
  }
  return (await res.json()) as SystemOneResponse;
}

export function createJevAi({
  systemOne = callTypeSafeSystemOne,
  model = DEFAULT_MODEL,
}: {
  systemOne?: SystemOneFn;
  model?: string;
} = {}): JevPort {
  return {
    async classify({ text }): Promise<Classification> {
      const result = await systemOne({
        model,
        state: text,
        questions: {
          label: {
            type: "choice",
            instructions:
              "How should an out-of-loop coding worker treat this ticket or review comment?",
            criteria: { ...LABEL_CRITERIA },
          },
          priority: {
            type: "choice",
            instructions: "If we notify the human, how urgent is it?",
            criteria: { ...PRIORITY_CRITERIA },
          },
        },
      });

      const label = result.answers.label.choice as Classification["label"];
      const priority = result.answers.priority.choice as Priority;
      const confidence =
        result.answers.label.confidence ??
        result.answers.label.probabilities?.[label] ??
        0.7;

      return { label, priority, confidence };
    },

    async shouldNotify({
      outcome,
      priority,
    }: {
      outcome: OutcomeKind;
      priority?: Priority;
    }) {
      const result = await systemOne({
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
            criteria: { ...NOTIFY_CRITERIA },
          },
        },
      });

      return result.answers.action.choice as NotifyAction;
    },
  };
}

/** True when JEV_API_KEY is set so we can call real TypeSafe Jev. */
export function canUseJevAi(): boolean {
  return Boolean(process.env.JEV_API_KEY?.trim());
}
