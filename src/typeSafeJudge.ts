/**
 * TypeSafe Judge adapter behind JudgePort — required for production judgment.
 * Auth: JUDGE_API_KEY from the TypeSafe console → POST https://api.typesafe.ai/v1/systemone
 */
import { recordTypesafeSpend } from "./budget.ts";
import { catalogChoiceKey } from "./coderModelCatalog.ts";
import { getJudgeSpendTicketId } from "./judgeSpendContext.ts";
import { log } from "./log.ts";
import type { Classification, ClassifyContext, Priority } from "./ports.ts";
import type {
  CiJudgeAction,
  CiJudgment,
  CoderModeAction,
  CoderModeChoice,
  CoderModelBand,
  CoderModelChoice,
  DeliveryShapeAction,
  DeliveryShapeJudgment,
  GrillAction,
  GrillJudgment,
  HumanReplyAction,
  HumanReplyJudgment,
  JudgePort,
  NotifyAction,
  NotifyJudgment,
  OrientAction,
  OrientJudgment,
  OutcomeKind,
  PrWatchAction,
  PrWatchJudgment,
} from "./judge.ts";

const TYPESAFE_URL = "https://api.typesafe.ai/v1/systemone";
const DEFAULT_MODEL = "jev-latest";

const LABEL_CRITERIA = {
  ready_to_code:
    "Actionable coding work an out-of-loop agent can implement without asking the human first. Specs, bugs, refactors, UI from a Figma link, clear review fix requests.",
  needs_you:
    "Blocked on a human decision: product preference, missing requirement, ambiguous tradeoff, credentials/access, or an open question that coding cannot resolve.",
  noise:
    "Non-actionable chatter: LGTM, thanks, emoji-only, empty praise, nitpicks that do not ask for a change, bot noise. Do not code and do not interrupt.",
} as const;

const PRIORITY_CRITERIA = {
  P0: "Urgent — human should be interrupted now if we notify (blocker, production risk, explicit ask).",
  P1: "Normal work — notify now for PR-ready / clear needs_you; otherwise digest is fine.",
  P2: "Low signal — prefer digest or silent; almost never interrupt.",
} as const;

const NOTIFY_CRITERIA = {
  now: "Interrupt the human immediately (Slack/webhook).",
  digest:
    "Hold this message for the next morning briefing — still useful, not urgent.",
  silent: "Do not notify and do not put this in the digest.",
} as const;

const PR_WATCH_CRITERIA = {
  watch:
    "Actively manage this PR: poll reviews, fix conflicts, treat as in-flight work.",
  pause:
    "Keep the PR in memory but do not follow up yet (typical: draft, WIP, waiting on author).",
  close:
    "Stop managing this PR — treat as done/abandoned for the manager (not necessarily merged).",
  needs_you:
    "Ambiguous situation — ask the human before watching or pausing further.",
} as const;

const CI_JUDGE_CRITERIA = {
  pass: "Treat CI as green enough to continue (e.g. cancelled flake, unrelated check).",
  fail: "Treat as a real failure — ask the coder to fix and push again.",
  pending: "Wait and re-observe; checks may still be recovering or re-running.",
  needs_you:
    "Cannot safely decide — ask the human (credentials, required check policy, product call).",
} as const;

const HUMAN_REPLY_CRITERIA = {
  resume_coding:
    "Continue coding: they answered the open decision with a usable preference/fact, OR the open needs_you was a setup/infra/coding failure and they indicate they fixed it or want another attempt.",
  dismiss:
    "The human cancelled or said not to do this — stop without coding.",
  human_question:
    "The human is asking the manager a clarifying question (what is X, can you show Y, what’s the label) rather than answering the open decision.",
  still_needs_you:
    "Still blocked — reply is unclear or incomplete and is not a clear clarifying question.",
  ignore:
    "Not a real answer (emoji-only, thanks, wrong chat noise) — leave needs_you as-is.",
} as const;

const CODER_MODEL_CRITERIA = {
  cheap:
    "Small/safe change — copy, typo, single-file tweak, obvious fix. Prefer lowest cost.",
  standard:
    "Normal feature or bugfix spanning a few files; default coding work.",
  strong:
    "Hard reasoning, large refactor, design-heavy UI, ambiguous architecture, or high blast radius.",
} as const;

const CODER_MODE_CRITERIA = {
  agent:
    "Scope is clear enough to implement directly — bug fix, small feature, obvious change.",
  plan:
    "Worth exploring first — multi-step design, unclear approach, cross-cutting change, or high blast radius. Plan then implement.",
  needs_you:
    "Cannot safely choose plan vs agent — missing product intent or the ticket is too ambiguous to even plan. Ask the human.",
} as const;

const GRILL_CRITERIA = {
  clear:
    "Enough product fact is present to code or plan without inventing preferences (copy, color, behavior, scope).",
  ask:
    "A material product decision is missing or ambiguous — ask the human one question before spending a Cloud Agent run.",
} as const;

const ORIENT_CRITERIA = {
  clear:
    "The ticket is short, familiar, or self-explanatory — the operator does not need a plain-English brief before grill/coding.",
  orient:
    "The ticket looks complex, domain-heavy, or packed with external references (specs, designs, docs) — send a simple-English brief with link digests so the operator can engage without reading everything first.",
} as const;

const DELIVERY_SHAPE_CRITERIA = {
  single_pr:
    "One reviewable PR is enough — small/clear change, single domain, or splitting would harm the reviewer.",
  stacked:
    "Clear multi-unit risk: dependency layers (schema→API→UI), multi-phase acceptance, or high blast radius where atomic stacked PRs protect review and CI.",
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
  probabilities?: Record<string, string | number>;
};

type SystemOneUsage = {
  input_tokens?: number;
  output_tokens?: number;
  inputTokens?: number;
  outputTokens?: number;
};

type SystemOneResponse = {
  model?: string;
  answers: Record<string, ChoiceAnswer>;
  usage?: SystemOneUsage;
};

export type SystemOneFn = (input: {
  state: unknown;
  questions: Record<string, ChoiceQuestion>;
  model?: string;
}) => Promise<SystemOneResponse>;

function usageInputTokens(usage?: SystemOneUsage): number {
  if (!usage) return 0;
  return Number(usage.input_tokens ?? usage.inputTokens ?? 0) || 0;
}

async function ledgerTypesafeUsage(usage?: SystemOneUsage): Promise<void> {
  const inputTokens = usageInputTokens(usage);
  if (inputTokens <= 0) return;
  try {
    const recorded = await recordTypesafeSpend({
      inputTokens,
      ticketId: getJudgeSpendTicketId(),
    });
    if (!recorded.skipped) {
      log.info("judge", "Recorded TypeSafe spend", {
        inputTokens,
        addedUsd: recorded.addedUsd,
        ticket: getJudgeSpendTicketId() ?? null,
      });
    }
  } catch (err) {
    log.warn("judge", "Could not record TypeSafe spend", {
      err: err instanceof Error ? err.message : String(err),
    });
  }
}

function resolveJudgeApiKey(override?: string): string {
  const key = override?.trim() || process.env.JUDGE_API_KEY?.trim();
  if (!key) {
    throw new Error(
      "JUDGE_API_KEY is required (TypeSafe console key) — judgment has no rules fallback",
    );
  }
  return key;
}

function makeTypeSafeSystemOne(apiKey: string): SystemOneFn {
  return async ({
    state,
    questions,
    model = DEFAULT_MODEL,
  }: {
    state: unknown;
    questions: Record<string, ChoiceQuestion>;
    model?: string;
  }) => {
    const res = await fetch(TYPESAFE_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model, state, questions }),
    });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 400);
      throw new Error(`TypeSafe Judge ${res.status}: ${body}`);
    }
    return (await res.json()) as SystemOneResponse;
  };
}

const VALID_LABELS = new Set(["ready_to_code", "needs_you", "noise"]);
const VALID_PRIORITIES = new Set(["P0", "P1", "P2"]);
const VALID_ACTIONS = new Set(["now", "digest", "silent"]);
const VALID_PR_WATCH = new Set(["watch", "pause", "close", "needs_you"]);
const VALID_CI_JUDGE = new Set(["pass", "fail", "pending", "needs_you"]);
const VALID_HUMAN_REPLY = new Set([
  "resume_coding",
  "dismiss",
  "still_needs_you",
  "human_question",
  "ignore",
]);
const VALID_CODER_MODEL = new Set(["cheap", "standard", "strong"]);
const VALID_CODER_MODE = new Set(["plan", "agent", "needs_you"]);
const VALID_GRILL = new Set(["clear", "ask"]);
const VALID_ORIENT = new Set(["clear", "orient"]);
const VALID_DELIVERY_SHAPE = new Set(["single_pr", "stacked"]);

export function createTypeSafeJudge({
  apiKey,
  systemOne,
  model = DEFAULT_MODEL,
}: {
  apiKey?: string;
  systemOne?: SystemOneFn;
  model?: string;
} = {}): JudgePort {
  // Hermetic tests may inject systemOne without a real key.
  const rawSystemOne =
    systemOne ?? makeTypeSafeSystemOne(resolveJudgeApiKey(apiKey));

  const callSystemOne: SystemOneFn = async (input) => {
    const result = await rawSystemOne(input);
    await ledgerTypesafeUsage(result.usage);
    return result;
  };

  return {
    async classify({
      text,
      context,
    }: {
      text: string;
      context?: ClassifyContext;
    }): Promise<Classification> {
      const hasReviewCtx = Boolean(
        context?.prUrl || context?.ticketGoal || context?.commenter,
      );
      const result = await callSystemOne({
        model,
        state: {
          role: "manager_classifier",
          text,
          ...(hasReviewCtx
            ? {
                reviewContext: {
                  ticketId: context?.ticketId ?? null,
                  ticketGoal: context?.ticketGoal
                    ? context.ticketGoal.slice(0, 1500)
                    : null,
                  prUrl: context?.prUrl ?? null,
                  changedFiles: (context?.changedFiles ?? []).slice(0, 40),
                  diffSummary: context?.diffSummary
                    ? context.diffSummary.slice(0, 4000)
                    : null,
                  commenter: context?.commenter ?? "unknown",
                  commenterLogin: context?.commenterLogin ?? null,
                },
              }
            : {}),
          guidance: [
            "You route work for an always-on coding manager.",
            "A question mark inside a URL or code snippet is not needs_you by itself.",
            hasReviewCtx
              ? [
                  "This is a PR review comment — use reviewContext (ticket goal, PR, files/diff, commenter).",
                  "ready_to_code only when the comment is a clear actionable defect in THIS PR vs the ticket.",
                  "noise for LGTM, praise, style nits, unrelated chatter, or bot fluff.",
                  "Bot commenters: higher bar — prefer noise unless the finding is a concrete defect tied to the diff.",
                  "If still unsure after context → needs_you (or noise for bots) — never blind ready_to_code.",
                ].join(" ")
              : [
                  "Review comments that ask for a concrete code change are ready_to_code.",
                  "Prefer needs_you when a preference or missing fact would make coding guess.",
                ].join(" "),
          ].join(" "),
        },
        questions: {
          label: {
            type: "choice",
            instructions: hasReviewCtx
              ? "Given ticket + PR context, is this review comment actionable, needs a human, or noise?"
              : "How should the out-of-loop coding worker treat this ticket or review comment?",
            criteria: { ...LABEL_CRITERIA },
          },
          priority: {
            type: "choice",
            instructions: "If we notify the human about this, how urgent is it?",
            criteria: { ...PRIORITY_CRITERIA },
          },
        },
      });

      const labelAnswer = result.answers.label;
      const priorityAnswer = result.answers.priority;
      if (!labelAnswer || !priorityAnswer) {
        throw new Error("TypeSafe Judge response missing label/priority answers");
      }
      const label = labelAnswer.choice as Classification["label"];
      const priority = priorityAnswer.choice as Priority;
      if (!VALID_LABELS.has(label) || !VALID_PRIORITIES.has(priority)) {
        throw new Error(
          `TypeSafe Judge returned invalid classify choice: ${label}/${priority}`,
        );
      }
      const confidence =
        labelAnswer.confidence ??
        Number(labelAnswer.probabilities?.[label] ?? 0.7);

      return { label, priority, confidence };
    },

    async shouldNotify({
      outcome,
      priority,
      title,
      body,
    }: {
      outcome: OutcomeKind;
      priority?: Priority;
      title?: string;
      body?: string;
    }): Promise<NotifyJudgment> {
      const result = await callSystemOne({
        model,
        state: {
          role: "manager_notify",
          outcome,
          priority: priority ?? null,
          title: title ?? null,
          bodyPreview: body ? body.slice(0, 500) : null,
          policy: [
            "pr_opened and needs_you → always now (human must act).",
            "paused_budget → always now (factory stopped accepting work).",
            "review_addressed → now if the human asked for the fix; else digest.",
            "queued → digest (they will see it in the morning briefing).",
            "ignored_noise → usually silent.",
            "P0 nudges toward now; P2 nudges toward digest or silent.",
            "Never spam: if the body is empty or duplicate noise, prefer silent.",
          ].join(" "),
        },
        questions: {
          action: {
            type: "choice",
            instructions:
              "Should the manager interrupt the human, hold for morning digest, or stay silent?",
            criteria: { ...NOTIFY_CRITERIA },
          },
        },
      });

      const actionAnswer = result.answers.action;
      if (!actionAnswer) {
        throw new Error("TypeSafe Judge response missing action answer");
      }
      const action = actionAnswer.choice as NotifyAction;
      if (!VALID_ACTIONS.has(action)) {
        throw new Error(`TypeSafe Judge returned invalid notify action: ${action}`);
      }
      return {
        action,
        reason: NOTIFY_CRITERIA[action] ?? `judge:${action}`,
      };
    },

    async judgePullRequest({
      prUrl,
      ticketId,
      currentStatus,
      github,
    }): Promise<PrWatchJudgment> {
      const result = await callSystemOne({
        model,
        state: {
          role: "manager_pr_watch",
          prUrl,
          ticketId: ticketId ?? null,
          currentStatus,
          github,
          guidance: [
            "You decide how an always-on coding manager should treat this remembered PR.",
            "Draft PRs are usually pause (do not spam review follow-ups) unless the human clearly wants WIP managed.",
            "Ready-for-review open PRs are usually watch.",
            "Conflicts on a watched open PR still mean watch (the worker will fix).",
            "close only when the manager should stop caring (superseded, converted, abandoned) — not for draft.",
            "needs_you when the facts are contradictory or a product decision is required.",
          ].join(" "),
        },
        questions: {
          action: {
            type: "choice",
            instructions:
              "How should the manager treat this pull request right now?",
            criteria: { ...PR_WATCH_CRITERIA },
          },
        },
      });

      const actionAnswer = result.answers.action;
      if (!actionAnswer) {
        throw new Error("TypeSafe Judge response missing PR watch action");
      }
      const action = actionAnswer.choice as PrWatchAction;
      if (!VALID_PR_WATCH.has(action)) {
        throw new Error(`TypeSafe Judge returned invalid PR watch action: ${action}`);
      }
      return {
        action,
        reason: `judge:${action}`,
      };
    },

    async judgeCi({ prUrl, observation }): Promise<CiJudgment> {
      const result = await callSystemOne({
        model,
        state: {
          role: "manager_ci_judge",
          prUrl,
          observation: {
            outcome: observation.outcome,
            detail: observation.detail,
            ambiguous: observation.ambiguous ?? false,
            failedCheckNames: observation.failedCheckNames ?? [],
          },
          guidance: [
            "Hard red failures and clear green are decided outside you.",
            "You only see soft/unclear CI (cancelled, timed_out, action_required, stale, startup_failure, etc.).",
            "Prefer fail when the named checks look like real quality gates that should block merge.",
            "Prefer pending when a re-run is likely to clarify.",
            "Prefer pass only when the signal is clearly unrelated or a known flake.",
            "needs_you when policy or credentials are required.",
          ].join(" "),
        },
        questions: {
          action: {
            type: "choice",
            instructions:
              "How should the manager treat this ambiguous CI observation?",
            criteria: { ...CI_JUDGE_CRITERIA },
          },
        },
      });

      const actionAnswer = result.answers.action;
      if (!actionAnswer) {
        throw new Error("TypeSafe Judge response missing CI judge action");
      }
      const action = actionAnswer.choice as CiJudgeAction;
      if (!VALID_CI_JUDGE.has(action)) {
        throw new Error(`TypeSafe Judge returned invalid CI judge action: ${action}`);
      }
      return {
        action,
        reason: `judge:${action}`,
      };
    },

    async judgeHumanReply({ text, openNeedsYou, memoryFacts }): Promise<HumanReplyJudgment> {
      if (openNeedsYou.length === 0) {
        return {
          action: "ignore",
          reason:  "judge:no-open-needs-you",
          note: "No open questions for the manager right now.",
        };
      }

      const result = await callSystemOne({
        model,
        state: {
          role: "manager_human_reply",
          text,
          openNeedsYou,
          memoryFacts: memoryFacts?.slice(0, 6000) || "(none)",
          guidance: [
            "The human is answering from their phone in natural language (or tapped a button).",
            "memoryFacts is local factory memory (jobs, the open decision text, journal). Use it. Do not invent tickets or treat a merged ticket as still waiting.",
            "Map the reply onto one open needs_you ticket when several exist. Prefer the ticket the memory shows they were just discussing.",
            "You only choose the route — you do not write the Telegram reply.",
            "resume_coding when they state a usable preference/fact for the open decision (even with extra chatter).",
            "Also resume_coding when the open needs_you was a coding/setup failure and they say they fixed the blocker or want to try again — do not require a product preference in that case.",
            "Example: 'use green but can I see the button?' → resume_coding.",
            "human_question when they mainly ask for missing context instead of answering (e.g. 'what is the CTA label?').",
            "still_needs_you when the reply is vague with neither an answer nor a clear question.",
            "dismiss when they cancel or say skip/don't do it.",
            "ignore for unrelated chatter that should not change job state.",
          ].join(" "),
        },
        questions: {
          action: {
            type: "choice",
            instructions: "What should the manager do with this human reply?",
            criteria: { ...HUMAN_REPLY_CRITERIA },
          },
        },
      });

      const actionAnswer = result.answers.action;
      if (!actionAnswer) {
        throw new Error("TypeSafe Judge response missing human-reply action");
      }
      const action = actionAnswer.choice as HumanReplyAction;
      if (!VALID_HUMAN_REPLY.has(action)) {
        throw new Error(
          `TypeSafe Judge returned invalid human-reply action: ${action}`,
        );
      }

      let ticketId = openNeedsYou[0]?.ticketId;
      if (openNeedsYou.length > 1) {
        const mentioned = openNeedsYou.find((item) =>
          text.toLowerCase().includes(item.ticketId.toLowerCase()),
        );
        if (mentioned) ticketId = mentioned.ticketId;
      }

      return {
        action,
        ticketId,
        // Judge cannot author prose — manager uses human text only as the coding brief on resume.
        note: action === "resume_coding" ? text.slice(0, 500) : undefined,
        reason: `judge:${action}`,
      };
    },

    async chooseCoderModel({
      text,
      priority,
      allowlist,
      defaultBand,
      catalog,
      history,
    }): Promise<CoderModelChoice> {
      if (catalog && catalog.length > 1) {
        const byKey = new Map(catalog.map((o) => [catalogChoiceKey(o.modelId), o]));
        const criteria: Record<string, string> = {};
        for (const [key, o] of byKey) {
          criteria[key] = `${o.modelId} (cost ${o.costTier}/5): ${o.bestFor}`;
        }
        const result = await callSystemOne({
          model,
          state: {
            role: "manager_coder_model_pick",
            text,
            priority: priority ?? null,
            earlierRunsOnThisTicket: history?.length ? history : null,
            guidance: [
              "Pick the model whose strengths fit this ticket best, then prefer lower cost among equally good fits.",
              "Cost is per agent minute; a cheap model that fails and reruns costs more than the right model once.",
              "If an earlier run on this ticket failed or was unusable, move up to a more capable model instead of repeating it.",
              "A model described as outside the subscription bills on top of the plan. Do not pick it for a first attempt.",
            ].join(" "),
          },
          questions: {
            model: {
              type: "choice",
              instructions: "Which coder model should run this ticket?",
              criteria,
            },
          },
        });
        const picked = byKey.get(result.answers.model?.choice ?? "");
        const fallback =
          catalog.find((o) => o.band === defaultBand) ?? catalog[0]!;
        const choice = picked ?? fallback;
        return {
          band: choice.band,
          modelId: choice.modelId,
          reason: picked
            ? `judge:model:${choice.modelId}`
            : `judge:model-fallback:${choice.modelId}`,
        };
      }

      const available = (
        Object.entries(allowlist) as Array<[CoderModelBand, string]>
      ).filter(([, id]) => Boolean(id?.trim()));
      if (available.length === 0) {
        throw new Error("chooseCoderModel requires a non-empty model allowlist");
      }
      if (available.length === 1) {
        const [band, modelId] = available[0]!;
        return { band, modelId, reason:  "judge:only-allowlisted-model" };
      }

      const criteria: Record<string, string> = {};
      for (const [band] of available) {
        criteria[band] = CODER_MODEL_CRITERIA[band];
      }

      const result = await callSystemOne({
        model,
        state: {
          role: "manager_coder_model",
          text,
          priority: priority ?? null,
          guidance: [
            "Pick the cheapest band that can still do the job well.",
            "Prefer cheap for tiny edits; strong only when complexity or risk warrants it.",
            "You only choose the band — the manager maps it to a concrete Cloud Agents model id.",
          ].join(" "),
        },
        questions: {
          band: {
            type: "choice",
            instructions: "Which coder model band should run this ticket?",
            criteria,
          },
        },
      });

      const answer = result.answers.band;
      if (!answer) {
        throw new Error("TypeSafe Judge response missing coder-model band");
      }
      let band = answer.choice as CoderModelBand;
      if (!VALID_CODER_MODEL.has(band) || !allowlist[band]?.trim()) {
        band = defaultBand;
        if (!allowlist[band]?.trim()) {
          band = available[0]![0];
        }
      }
      const modelId = allowlist[band]!.trim();
      return { band, modelId, reason: `judge:${band}` };
    },

    async chooseCoderMode({ text, priority }): Promise<CoderModeChoice> {
      const result = await callSystemOne({
        model,
        state: {
          role: "manager_coder_mode",
          text,
          priority: priority ?? null,
          guidance: [
            "You decide how the Cloud Agent should start — the human does not pick this.",
            "Prefer agent when the path is obvious; plan when exploration will save wasted coding turns.",
            "needs_you only when you cannot even plan without a human product call.",
          ].join(" "),
        },
        questions: {
          action: {
            type: "choice",
            instructions:
              "Should the coder plan first, implement directly, or ask the human?",
            criteria: { ...CODER_MODE_CRITERIA },
          },
        },
      });

      const answer = result.answers.action;
      if (!answer) {
        throw new Error("TypeSafe Judge response missing coder-mode action");
      }
      const action = answer.choice as CoderModeAction;
      if (!VALID_CODER_MODE.has(action)) {
        throw new Error(
          `TypeSafe Judge returned invalid coder-mode action: ${action}`,
        );
      }
      return {
        action,
        reason: `judge:${action}`,
        ...(action === "needs_you"
          ? {
              note:
                "How should we approach this ticket — explore/plan first, or implement now? Add any missing constraints.",
            }
          : {}),
      };
    },

    async grillTicket({ text, priority }): Promise<GrillJudgment> {
      const result = await callSystemOne({
        model,
        state: {
          role: "manager_ticket_grill",
          text,
          priority: priority ?? null,
          guidance: [
            "This is async ticket refinement before an expensive Cloud Agent run.",
            "clear when a careful coder would not need to invent a product preference.",
            "ask when copy, color, UX behavior, scope tradeoff, or similar is unresolved.",
            "A question mark inside a URL is not by itself a reason to ask.",
            "You only choose clear vs ask — the manager writes the question.",
          ].join(" "),
        },
        questions: {
          action: {
            type: "choice",
            instructions:
              "Is this ticket clear enough to spend a Cloud Agent, or must we grill the human first?",
            criteria: { ...GRILL_CRITERIA },
          },
        },
      });

      const answer = result.answers.action;
      if (!answer) {
        throw new Error("TypeSafe Judge response missing grill action");
      }
      const action = answer.choice as GrillAction;
      if (!VALID_GRILL.has(action)) {
        throw new Error(`TypeSafe Judge returned invalid grill action: ${action}`);
      }
      return { action, reason: `judge:${action}` };
    },

    async orientTicket({ text, priority }): Promise<OrientJudgment> {
      const result = await callSystemOne({
        model,
        state: {
          role: "manager_ticket_orient",
          text,
          priority: priority ?? null,
          guidance: [
            "Decide whether the human needs a plain-English ticket brief before grill/coding.",
            "orient when complexity, unfamiliar domain, or many external links would leave them unable to answer later questions.",
            "clear for short familiar tickets — do not brief every ticket.",
            "You only choose clear vs orient — the manager writes the brief.",
          ].join(" "),
        },
        questions: {
          action: {
            type: "choice",
            instructions:
              "Should we send a simple-English orientation brief for this ticket, or skip straight to grill/coding?",
            criteria: { ...ORIENT_CRITERIA },
          },
        },
      });

      const answer = result.answers.action;
      if (!answer) {
        throw new Error("TypeSafe Judge response missing orient action");
      }
      const action = answer.choice as OrientAction;
      if (!VALID_ORIENT.has(action)) {
        throw new Error(
          `TypeSafe Judge returned invalid orient action: ${action}`,
        );
      }
      return { action, reason: `judge:${action}` };
    },

    async chooseDeliveryShape({
      text,
      priority,
    }): Promise<DeliveryShapeJudgment> {
      const result = await callSystemOne({
        model,
        state: {
          role: "manager_delivery_shape",
          text,
          priority: priority ?? null,
          guidance: [
            "Default to single_pr — over-stacking taxes human review attention.",
            "Choose stacked only when a single PR would clearly create a large multi-layer review or force half-baked intermediate states.",
            "Do not stack for typos, copy tweaks, or single-file fixes.",
            "You only choose the shape — the manager plans layers and runs the coder.",
          ].join(" "),
        },
        questions: {
          action: {
            type: "choice",
            instructions:
              "Should this ticket ship as one PR or a stacked sequence of atomic PRs?",
            criteria: { ...DELIVERY_SHAPE_CRITERIA },
          },
        },
      });

      const answer = result.answers.action;
      if (!answer) {
        throw new Error("TypeSafe Judge response missing delivery-shape action");
      }
      const action = answer.choice as DeliveryShapeAction;
      if (!VALID_DELIVERY_SHAPE.has(action)) {
        throw new Error(
          `TypeSafe Judge returned invalid delivery-shape action: ${action}`,
        );
      }
      return { action, reason: `judge:${action}` };
    },
  };
}

/** True when a Judge API key is available (arg, or JUDGE_API_KEY env). */
export function canUseTypeSafeJudge(apiKey?: string): boolean {
  return Boolean(apiKey?.trim() || process.env.JUDGE_API_KEY?.trim());
}

