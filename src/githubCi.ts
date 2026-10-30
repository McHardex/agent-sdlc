/**
 * CiPort backed by GitHub Checks + commit status APIs.
 * Empty check set ⇒ pass (sandbox repos often have no CI).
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
    owner: match[1],
    repo: match[2],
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

    const pendingChecks = checkRuns.filter(
      (run) => run.status !== "completed",
    );
    const failedChecks = checkRuns.filter(
      (run) =>
        run.status === "completed" &&
        run.conclusion !== "success" &&
        run.conclusion !== "neutral" &&
        run.conclusion !== "skipped",
    );

    const pendingLegacy = legacy.filter(
      (s) => s.state === "pending",
    );
    const failedLegacy = legacy.filter(
      (s) => s.state === "failure" || s.state === "error",
    );

    if (failedChecks.length > 0 || failedLegacy.length > 0) {
      const names = [
        ...failedChecks.map((r) => r.name),
        ...failedLegacy.map((s) => s.context),
      ];
      return {
        outcome: "fail",
        detail: `checks red on ${prUrl}: ${names.join(", ") || "unknown"}`,
      };
    }

    if (
      pendingChecks.length > 0 ||
      pendingLegacy.length > 0 ||
      status.state === "pending"
    ) {
      return {
        outcome: "pending",
        detail: `checks pending on ${prUrl}`,
      };
    }

    return { outcome: "pass", detail: `checks green on ${prUrl}` };
  },
};
