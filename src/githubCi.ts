/**
 * CiPort backed by GitHub Checks + commit status APIs.
 * Empty check set ⇒ pass (sandbox repos often have no CI).
 * Soft failures (cancelled / timed_out / …) are marked ambiguous for Jev.
 */
import type { CiPort } from "./ports.ts";
import { resolveGithubToken } from "./githubAuth.ts";

export function parsePullRequestUrl(prUrl: string): {
  owner: string;
  repo: string;
  number: number;
} | null {
  const match = prUrl.match(
    /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/,
  );
  if (!match) return null;
  return {
    owner: match[1]!,
    repo: match[2]!,
    number: Number(match[3]),
  };
}

type CheckRun = {
  name: string;
  status: string;
  conclusion: string | null;
};

type CombinedStatus = {
  state: string;
  statuses: Array<{ context: string; state: string }>;
};

/** Conclusions that are red but not a clear "code is broken" signal. */
const AMBIGUOUS_CONCLUSIONS = new Set([
  "cancelled",
  "timed_out",
  "action_required",
  "startup_failure",
  "stale",
]);

/** Advisory bots that must not block stack promote / merge-ready. */
function isAdvisoryCheck(name: string): boolean {
  return /bugbot|cursor bot|copilot review/i.test(name);
}

async function githubGet<T>(url: string, token: string): Promise<T> {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!res.ok) {
    throw new Error(`GitHub CI API ${res.status}: ${await res.text()}`);
  }
  return (await res.json()) as T;
}

export const githubCi: CiPort = {
  async observePullRequest({ prUrl }) {
    const parsed = parsePullRequestUrl(prUrl);
    if (!parsed) {
      return { outcome: "fail", detail: `unrecognized PR URL: ${prUrl}` };
    }

    const token = resolveGithubToken();
    const { owner, repo, number } = parsed;

    const pr = await githubGet<{ head: { sha: string } }>(
      `https://api.github.com/repos/${owner}/${repo}/pulls/${number}`,
      token,
    );
    const sha = pr.head.sha;

    const checks = await githubGet<{ check_runs: CheckRun[] }>(
      `https://api.github.com/repos/${owner}/${repo}/commits/${sha}/check-runs`,
      token,
    );

    const status = await githubGet<CombinedStatus>(
      `https://api.github.com/repos/${owner}/${repo}/commits/${sha}/status`,
      token,
    );

    const checkRuns = checks.check_runs ?? [];
    const legacy = status.statuses ?? [];

    if (checkRuns.length === 0 && legacy.length === 0) {
      return {
        outcome: "pass",
        detail: `no CI checks on ${owner}/${repo}@${sha.slice(0, 7)}`,
      };
    }

    const actionableChecks = checkRuns.filter(
      (run) => !isAdvisoryCheck(run.name),
    );
    const pendingChecks = actionableChecks.filter(
      (run) => run.status !== "completed",
    );
    const completedBad = actionableChecks.filter(
      (run) =>
        run.status === "completed" &&
        run.conclusion !== "success" &&
        run.conclusion !== "neutral" &&
        run.conclusion !== "skipped",
    );
    const hardFailed = completedBad.filter(
      (run) => !AMBIGUOUS_CONCLUSIONS.has((run.conclusion ?? "").toLowerCase()),
    );
    const softFailed = completedBad.filter((run) =>
      AMBIGUOUS_CONCLUSIONS.has((run.conclusion ?? "").toLowerCase()),
    );

    const pendingLegacy = legacy.filter((s) => s.state === "pending");
    const failedLegacy = legacy.filter(
      (s) => s.state === "failure" || s.state === "error",
    );

    if (hardFailed.length > 0 || failedLegacy.length > 0) {
      const names = [
        ...hardFailed.map((r) => r.name),
        ...failedLegacy.map((s) => s.context),
      ];
      return {
        outcome: "fail",
        detail: `checks red on ${prUrl}: ${names.join(", ") || "unknown"}`,
        failedCheckNames: names,
      };
    }

    if (softFailed.length > 0) {
      const names = softFailed.map((r) => `${r.name}(${r.conclusion})`);
      return {
        outcome: "fail",
        detail: `checks unclear on ${prUrl}: ${names.join(", ")}`,
        ambiguous: true,
        failedCheckNames: softFailed.map((r) => r.name),
      };
    }

    // Combined commit status often stays "pending" with an empty statuses[]
    // when the repo only uses Check Runs (Actions). That ghost must not block
    // stack promote — trust completed actionable checks instead.
    const ghostCombinedPending =
      status.state === "pending" &&
      legacy.length === 0 &&
      actionableChecks.length > 0;
    if (
      pendingChecks.length > 0 ||
      pendingLegacy.length > 0 ||
      (status.state === "pending" && !ghostCombinedPending)
    ) {
      return {
        outcome: "pending",
        detail: `checks pending on ${prUrl}`,
      };
    }

    return { outcome: "pass", detail: `checks green on ${prUrl}` };
  },
};
