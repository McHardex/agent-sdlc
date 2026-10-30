import type { CiObservation, CiPort } from "./ports.ts";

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

/** Demo/testing helper: scripted pass / fail / pending in order. */
export function createScriptedCi(
  results: Array<CiObservation["outcome"]>,
): CiPort {
  let index = 0;
  return {
    async observePullRequest({ prUrl }) {
      const outcome = results[Math.min(index, results.length - 1)] ?? "pass";
      index += 1;
      if (outcome === "pass") {
        return { outcome, detail: `checks green on ${prUrl}` };
      }
      if (outcome === "pending") {
        return { outcome, detail: `checks pending on ${prUrl}` };
      }
      return { outcome, detail: `checks red on ${prUrl}: lint` };
    },
  };
}
