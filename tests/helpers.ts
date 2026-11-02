import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { JobRecord, MemoryPort, NotifierPort } from "../src/ports.ts";
import type {
  CiJudgeAction,
  CiJudgment,
  JevPort,
  NotifyAction,
  OutcomeKind,
  PrWatchAction,
  PrWatchJudgment,
} from "../src/jev.ts";
import type { SystemOneFn } from "../src/jevAi.ts";
import { createJevAi } from "../src/jevAi.ts";
import {
  deriveAcceptanceCriteria,
  formatCriteriaFallbackSection,
} from "../src/acceptance.ts";
import { discoverCoderModelAllowlist } from "../src/coderModels.ts";
import { parsePullRequestUrl } from "../src/githubCi.ts";
import type { PrMergeState } from "../src/githubPrMerge.ts";
import type { waitForPullRequestMergeState } from "../src/githubPrMerge.ts";
import { runJob, type RunJobInput } from "../src/runJob.ts";
import { ensureDefaultWorkspace } from "../src/workspace.ts";
import type { CoderPort } from "../src/ports.ts";
import { createScriptedCi, permissiveCi } from "../src/ci.ts";

/** DoD-passing fake PR body for hermetic tests only. */
export function fakePrBody(task: string): string {
  return [
    "Opened by test coder.",
    "",
    formatCriteriaFallbackSection(deriveAcceptanceCriteria(task)),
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

/** Non-conflicting merge state for fake PR URLs — no GitHub HTTP. */
export function hermeticMergeState(prUrl: string): PrMergeState {
  const parsed = parsePullRequestUrl(prUrl);
  return {
    prUrl,
    number: parsed?.number ?? 1,
    state: "open",
    draft: false,
    merged: false,
    title: "hermetic",
    mergeable: true,
    mergeableState: "clean",
    headSha: "c".repeat(40),
    baseSha: "d".repeat(40),
    baseRef: "main",
    conflicting: false,
  };
}

export const hermeticGetMergeState: typeof waitForPullRequestMergeState = async ({
  prUrl,
}) => hermeticMergeState(prUrl);

export const hermeticDiscoverCoderModels: typeof discoverCoderModelAllowlist =
  async () => ({
    allowlist: { standard: "composer-2" },
    models: [],
  });

const hermeticRunJobInjections = {
  getMergeState: hermeticGetMergeState,
  discoverCoderModels: hermeticDiscoverCoderModels,
} as const;

/** Defaults for runJob in integration tests (mock GitHub merge + model list). */
export function hermeticRunJobDefaults(): typeof hermeticRunJobInjections {
  return hermeticRunJobInjections;
}

/** runJob wired for hermetic integration tests — no outbound network. */
export function hermeticRunJob(input: RunJobInput) {
  return runJob({ ...hermeticRunJobInjections, ...input });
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

export function notifierStub(): NotifierPort & { titles: string[]; bodies: string[] } {
  const titles: string[] = [];
  const bodies: string[] = [];
  return {
    titles,
    bodies,
    async notify({ title, body }) {
      titles.push(title);
      bodies.push(body);
    },
  };
}

export function fakeCoder(): CoderPort {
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

  if (role === "manager_brief_follow_up") {
    const replyText = String((state as { text?: string }).text ?? "").toLowerCase();
    const hinted = (state as { hintedTicketId?: string | null }).hintedTicketId;
    const items = (state as { items?: Array<{ ticketId: string }> }).items ?? [];
    // Brief chat is Q&A-only — scripted Jev prefers answer (manager may remap legacy actions).
    let action = "answer";
    if (/^(ok|thanks|ty|👍|hello|hi|hey)[.!]*$/.test(replyText.trim())) {
      action = "ignore";
    } else if (
      !hinted &&
      items.length > 1 &&
      !items.some((i) => replyText.includes(i.ticketId.toLowerCase())) &&
      !/\b(gh-\d+|pr\s*#?\s*\d+|#\d+)\b/.test(replyText)
    ) {
      action = "clarify";
    }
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

export function scriptedJev(): JevPort {
  return createJevAi({ systemOne: scriptedSystemOne });
}

/** Force notify decisions for runJob paths under test. */
export function jevWithNotify(
  base: JevPort,
  notify: (outcome: OutcomeKind) => NotifyAction,
): JevPort {
  return {
    ...base,
    shouldNotify: async ({ outcome }) => {
      const action = notify(outcome);
      return { action, reason: `test:${action}` };
    },
  };
}

export function jevWithPrJudge(
  base: JevPort,
  judge: (draft: boolean) => PrWatchJudgment,
): JevPort {
  return {
    ...base,
    judgePullRequest: async ({ github }) => judge(Boolean(github.draft)),
  };
}

export function jevWithCiJudge(
  base: JevPort,
  judge: () => CiJudgment,
): JevPort {
  return {
    ...base,
    judgeCi: async () => judge(),
  };
}
