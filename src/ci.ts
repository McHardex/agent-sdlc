import type { CiObservation, CiPort } from "./ports.ts";
import type { JevPort } from "./jev.ts";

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
 * Wrap a CiPort so ambiguous observations go through Jev.
 * Clear pass / fail / pending are returned unchanged.
 */
export function createJudgingCi({
  ci,
  jev,
}: {
  ci: CiPort;
  jev: JevPort;
}): CiPort {
  return {
    async observePullRequest(input) {
      const observation = await ci.observePullRequest(input);
      if (!observation.ambiguous) return observation;

      const judgment = await jev.judgeCi({
        prUrl: input.prUrl,
        observation,
      });
      return {
        outcome: judgment.action,
        detail: `${observation.detail} → jev:${judgment.action} (${judgment.reason})`,
        ...(observation.failedCheckNames
          ? { failedCheckNames: observation.failedCheckNames }
          : {}),
      };
    },
  };
}
