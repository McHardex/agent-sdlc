import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { JobRecord, MemoryPort, NotifierPort } from "../src/ports.ts";
import type {
  CiJudgeAction,
  CiJudgment,
  JudgePort,
  NotifyAction,
  OutcomeKind,
  PrWatchAction,
  PrWatchJudgment,
} from "../src/judge.ts";
import type { SystemOneFn } from "../src/typeSafeJudge.ts";
import { createTypeSafeJudge } from "../src/typeSafeJudge.ts";
import {
  deriveAcceptanceCriteria,
  formatCriteriaFallbackSection,
} from "../src/acceptance.ts";
import { ensureDefaultWorkspace } from "../src/workspace.ts";
import type { CloudAgentCoderPort } from "../src/ports.ts";
import { createScriptedCi, permissiveCi } from "../src/ci.ts";

/** PR-readiness-passing fake PR body for hermetic tests only. */
export function fakePrBody(task: string): string {
  return [
    "Opened by test coder.",
    "",
    formatCriteriaFallbackSection(deriveAcceptanceCriteria(task)),
    "",
    "## Verification",
    "- Band: heavy",
    "- Pre-PR Matt review: completed (Spec + Standards clean)",
    "- Spec: Matches ticket only",
    "- Standards: Follows repo patterns",
  ].join("\n");
}

/** Full fake startTask result (includes branch for CI followUp retries). */
export function fakeStartTaskResult({
  task,
  prNumber = 1,
  branch = "agent/demo",
}: {
  task: string;
  prNumber?: number;
  branch?: string;
}) {
  return {
    prUrl: `https://github.com/example/test/pull/${prNumber}`,
    prBody: fakePrBody(task),
    branch,
  };
}

/** Isolate `.data` for one integration test. */
export async function withIsolatedData<T>(
  fn: () => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), "agent-sdlc-test-"));
  const prev = process.env.AGENT_SDLC_DATA_DIR;
  process.env.AGENT_SDLC_DATA_DIR = dir;
  try {
    await ensureDefaultWorkspace();
    return await fn();
  } finally {
    if (prev === undefined) delete process.env.AGENT_SDLC_DATA_DIR;
    else process.env.AGENT_SDLC_DATA_DIR = prev;
    await rm(dir, { recursive: true, force: true });
  }
}

export function memoryStub(): MemoryPort & { rows: JobRecord[] } {
  const rows: JobRecord[] = [];
  return {
    rows,
    async saveJob(job) {
      rows.push(job);
    },
    async listJobs() {
      return [...rows];
    },
    async replaceJobs(jobs) {
      rows.length = 0;
      rows.push(...jobs);
    },
  };
}

export function notifierStub(): NotifierPort & {
  titles: string[];
  bodies: string[];
  choiceBatches: NonNullable<Parameters<NotifierPort["notify"]>[0]["choices"]>[];
} {
  const titles: string[] = [];
  const bodies: string[] = [];
  const choiceBatches: NonNullable<
    Parameters<NotifierPort["notify"]>[0]["choices"]
  >[] = [];
  return {
    titles,
    bodies,
    choiceBatches,
    async notify({ title, body, choices }) {
      titles.push(title);
      bodies.push(body);
      if (choices?.length) choiceBatches.push(choices);
    },
  };
}

export function fakeCoder(): CloudAgentCoderPort {
  return {
    async startTask({ task }) {
      return fakeStartTaskResult({ task });
    },
    async followUp() {
      return { pushed: true as const };
    },
    async steer() {
      return { delivery: "steered" as const };
    },
  };
}

/**
 * Fixed stacked-PR layers for hermetic tests.
 * Pass as `stackedPrPlanner` into runJob — do not use env vars.
 */
export function scriptedStackPlanner(
  layers: Array<{
    title: string;
    scope: string;
    acceptance: string;
    dependsOn?: string;
  }> = [
    {
      title: "Foundation contracts and core behavior",
      scope: "schema + core",
      acceptance: "CI green",
    },
    {
      title: "Adapters, UI, and wiring",
      scope: "UI on foundation",
      acceptance: "usable",
      dependsOn: "layer 1",
    },
  ],
) {
  return {
    async plan() {
      return layers;
    },
  };
}

export { createScriptedCi, permissiveCi };

/** Deterministic TypeSafe stand-in for integration tests (no network). */
export const scriptedSystemOne: SystemOneFn = async ({ state, questions }) => {
  const text =
    typeof state === "string"
      ? state
      : String((state as { text?: string }).text ?? JSON.stringify(state));

  if ("label" in questions) {
    const needsYou = text.includes("?");
    const noise =
      text.toLowerCase().includes("lgtm") || text.toLowerCase().includes("nit:");
    const label = needsYou ? "needs_you" : noise ? "noise" : "ready_to_code";
    const priority = needsYou ? "P0" : noise ? "P2" : "P1";
    return {
      answers: {
        label: {
          type: "choice",
          choice: label,
          confidence: 0.9,
          probabilities: { [label]: 0.9 },
        },
        priority: {
          type: "choice",
          choice: priority,
          confidence: 0.9,
          probabilities: { [priority]: 0.9 },
        },
      },
    };
  }

  // PR watch judgment (manager_pr_watch)
  const role = (state as { role?: string }).role;
  if (role === "manager_pr_watch") {
    const github = (state as { github?: { draft?: boolean } }).github;
    const action: PrWatchAction = github?.draft ? "pause" : "watch";
    return {
      answers: {
        action: {
          type: "choice",
          choice: action,
          confidence: 0.9,
          probabilities: { [action]: 0.9 },
        },
      },
    };
  }

  if (role === "manager_ci_judge") {
    const detail =
      (state as { observation?: { detail?: string } }).observation?.detail ??
      "";
    const action: CiJudgeAction = detail.includes("needs_you")
      ? "needs_you"
      : detail.includes("pass")
        ? "pass"
        : "fail";
    return {
      answers: {
        action: {
          type: "choice",
          choice: action,
          confidence: 0.9,
          probabilities: { [action]: 0.9 },
        },
      },
    };
  }

  if (role === "manager_human_reply") {
    const replyText = String((state as { text?: string }).text ?? "").toLowerCase();
    const action =
      replyText.includes("skip") || replyText.includes("cancel")
        ? "dismiss"
        : /\b(what|what's|where's|where|which|who|how|can you|do you)\b/.test(
              replyText,
            ) || replyText.trim().endsWith("?")
          ? "human_question"
          : replyText.length < 3
            ? "still_needs_you"
            : "resume_coding";
    return {
      answers: {
        action: {
          type: "choice",
          choice: action,
          confidence: 0.9,
          probabilities: { [action]: 0.9 },
        },
      },
    };
  }

  if (role === "manager_coder_model_pick") {
    const criteria =
      (questions as { model?: { criteria?: Record<string, string> } }).model
        ?.criteria ?? {};
    const t = text.toLowerCase();
    const want = /figma|refactor|architect|redesign/.test(t)
      ? "opus"
      : /typo|copy|rename|wording/.test(t)
        ? "composer"
        : "sonnet";
    const key =
      Object.entries(criteria).find(([, line]) =>
        line.toLowerCase().includes(want),
      )?.[0] ?? Object.keys(criteria)[0];
    return {
      answers: {
        model: {
          type: "choice",
          choice: key ?? "m_composer_2_5",
          confidence: 0.9,
          probabilities: {},
        },
      },
    };
  }

  if (role === "manager_coder_model") {
    const t = text.toLowerCase();
    const band = /figma|refactor|architect|redesign/.test(t)
      ? "strong"
      : /typo|copy|rename|wording/.test(t)
        ? "cheap"
        : "standard";
    return {
      answers: {
        band: {
          type: "choice",
          choice: band,
          confidence: 0.9,
          probabilities: { [band]: 0.9 },
        },
      },
    };
  }

  if (role === "manager_coder_mode") {
    const t = text.toLowerCase();
    const action = /unsure|ambiguous|which approach|how should we/.test(t)
      ? "needs_you"
      : /architect|redesign|migrate|multi-step|figma|refactor across/.test(t)
        ? "plan"
        : "agent";
    return {
      answers: {
        action: {
          type: "choice",
          choice: action,
          confidence: 0.9,
          probabilities: { [action]: 0.9 },
        },
      },
    };
  }

  if (role === "manager_ticket_grill") {
    // Distinct from classify "?": grill catches preference/UI ambiguity on otherwise-ready tickets.
    const action = /cta|button|color|prefer|copy|label|brand/i.test(text)
      ? "ask"
      : "clear";
    return {
      answers: {
        action: {
          type: "choice",
          choice: action,
          confidence: 0.9,
          probabilities: { [action]: 0.9 },
        },
      },
    };
  }

  if (role === "manager_ticket_orient") {
    // Orient when ticket looks heavy / link-rich; skip for short familiar copy.
    const action =
      /https?:\/\//i.test(text) ||
      /figma|spec|architecture|migrate|multi-step|domain/i.test(text)
        ? "orient"
        : "clear";
    return {
      answers: {
        action: {
          type: "choice",
          choice: action,
          confidence: 0.9,
          probabilities: { [action]: 0.9 },
        },
      },
    };
  }

  if (role === "manager_delivery_shape") {
    const t = text.toLowerCase();
    const action =
      /(frontend|backend|api|schema|database).{0,60}(and|,).{0,40}(frontend|backend|api|schema|ui)/i.test(
        t,
      ) ||
      /\b(phase 1|phase 2|step 1|step 2|multi-step|stacked)\b/i.test(t)
        ? "stacked"
        : "single_pr";
    return {
      answers: {
        action: {
          type: "choice",
          choice: action,
          confidence: 0.9,
          probabilities: { [action]: 0.9 },
        },
      },
    };
  }

  const outcome = (state as { outcome?: OutcomeKind }).outcome;
  const action: NotifyAction =
    outcome === "pr_opened" || outcome === "needs_you"
      ? "now"
      : outcome === "queued" || outcome === "review_addressed"
        ? "digest"
        : "silent";

  return {
    answers: {
      action: {
        type: "choice",
        choice: action,
        confidence: 0.9,
        probabilities: { [action]: 0.9 },
      },
    },
  };
};

export function scriptedJudge(): JudgePort {
  return createTypeSafeJudge({ systemOne: scriptedSystemOne });
}

/** Force notify decisions for runJob paths under test. */
export function judgeWithNotify(
  base: JudgePort,
  notify: (outcome: OutcomeKind) => NotifyAction,
): JudgePort {
  return {
    ...base,
    shouldNotify: async ({ outcome }) => {
      const action = notify(outcome);
      return { action, reason: `test:${action}` };
    },
  };
}

export function judgeWithPrJudge(
  base: JudgePort,
  judge: (draft: boolean) => PrWatchJudgment,
): JudgePort {
  return {
    ...base,
    judgePullRequest: async ({ github }) => judge(Boolean(github.draft)),
  };
}

export function judgeWithCiJudge(
  base: JudgePort,
  judge: () => CiJudgment,
): JudgePort {
  return {
    ...base,
    judgeCi: async () => judge(),
  };
}
