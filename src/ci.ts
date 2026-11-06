import type { CiObservation, CiPort } from "./ports.ts";
import type { JudgePort } from "./judge.ts";

/**
 * Default local adapter: treat “no CI configured” as pass.
 * Swap for `githubCi` when wiring real repos.
 */
export const permissiveCi: CiPort = {
  async observePullRequest({ prUrl }) {
    return {
      outcome: "pass",
      detail: `CI not configured; allowing ${prUrl}`,
    };
  },
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Poll CI until it leaves pending (or attempts exhaust).
 * Used so stacked layers promote in-process — not via Ticket Intake/review cron.
 * Hermetic example.com PRs return immediately unless `force` (tests).
 */
export async function waitForCiObservation({
  ci,
  prUrl,
  attempts = 36,
  delayMs = 10_000,
  initial,
  force = false,
}: {
  ci: CiPort;
  prUrl: string;
  attempts?: number;
  delayMs?: number;
  initial?: CiObservation;
  /** When true, poll even for example.com stubs (hermetic pending→pass). */
  force?: boolean;
}): Promise<CiObservation> {
  let last =
    initial ?? (await ci.observePullRequest({ prUrl }));
  if (last.outcome !== "pending") return last;
  // Demo / hermetic stubs — do not burn wall clock unless a test forces it.
  if (!force && /github\.com\/example\//i.test(prUrl)) return last;

  for (let i = 0; i < attempts; i++) {
    if (delayMs > 0) await sleep(delayMs);
    last = await ci.observePullRequest({ prUrl });
    if (last.outcome !== "pending") return last;
  }
  return last;
}

/** Demo/testing helper: scripted pass / fail / pending / ambiguous in order. */
export function createScriptedCi(
  results: Array<CiObservation["outcome"] | "ambiguous_fail">,
): CiPort {
  let index = 0;
  return {
    async observePullRequest({ prUrl }) {
      const raw = results[Math.min(index, results.length - 1)] ?? "pass";
      index += 1;
      if (raw === "ambiguous_fail") {
        return {
          outcome: "fail",
          detail: `checks unclear on ${prUrl}: lint(cancelled)`,
          ambiguous: true,
          failedCheckNames: ["lint"],
        };
      }
      if (raw === "pass") {
        return { outcome: "pass", detail: `checks green on ${prUrl}` };
      }
      if (raw === "pending") {
        return { outcome: "pending", detail: `checks pending on ${prUrl}` };
      }
      if (raw === "needs_you") {
        return { outcome: "needs_you", detail: `CI needs a decision on ${prUrl}` };
      }
      return { outcome: "fail", detail: `checks red on ${prUrl}: lint` };
    },
  };
}

/**
 * Wrap a CiPort so ambiguous observations go through Judge.
 * Clear pass / fail / pending are returned unchanged.
 */
export function createJudgingCi({
  ci, judge,
}: {
  ci: CiPort;
  judge: JudgePort;
}): CiPort {
  return {
    async observePullRequest(input) {
      const observation = await ci.observePullRequest(input);
      if (!observation.ambiguous) return observation;

      const judgment = await judge.judgeCi({
        prUrl: input.prUrl,
        observation,
      });
      return {
        outcome: judgment.action,
        detail: `${observation.detail} → judge:${judgment.action} (${judgment.reason})`,
        ...(observation.failedCheckNames
          ? { failedCheckNames: observation.failedCheckNames }
          : {}),
      };
    },
  };
}
