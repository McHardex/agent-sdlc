/**
 * GitHub native Stacked Pull Requests (REST Stacks API).
 * Required substrate for UC1 stacked delivery — not optional glue.
 */
import { resolveGithubToken } from "./githubAuth.ts";
import { parsePullRequestUrl } from "./githubCi.ts";
import { parseOwnerRepo } from "./githubTracker.ts";
import { log } from "./log.ts";

const API_VERSION = "2026-03-10";

export type GithubStackSummary = {
  number: number;
  pullRequestNumbers: number[];
};

function ownerRepoFromUrl(repoUrl: string): { owner: string; repo: string } {
  const path = repoUrl
    .trim()
    .replace(/^https?:\/\/github\.com\//, "")
    .replace(/\.git$/, "")
    .replace(/\/$/, "");
  return parseOwnerRepo(path);
}

async function githubJson<T>(input: {
  method: string;
  path: string;
  body?: unknown;
  token?: string;
}): Promise<{ ok: true; data: T } | { ok: false; status: number; text: string }> {
  const token = input.token ?? resolveGithubToken();
  const res = await fetch(`https://api.github.com${input.path}`, {
    method: input.method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": API_VERSION,
      ...(input.body ? { "Content-Type": "application/json" } : {}),
    },
    ...(input.body ? { body: JSON.stringify(input.body) } : {}),
  });
  const text = await res.text();
  if (!res.ok) {
    return { ok: false, status: res.status, text };
  }
  if (!text.trim()) {
    return { ok: true, data: {} as T };
  }
  return { ok: true, data: JSON.parse(text) as T };
}

function parseStackPayload(raw: unknown): GithubStackSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const number = Number(o.number ?? o.stack_number);
  if (!Number.isFinite(number) || number <= 0) return null;
  const prsRaw = o.pull_requests ?? o.pullRequests ?? [];
  const pullRequestNumbers: number[] = [];
  if (Array.isArray(prsRaw)) {
    for (const item of prsRaw) {
      if (typeof item === "number") pullRequestNumbers.push(item);
      else if (item && typeof item === "object") {
        const n = Number(
          (item as { number?: number; pull_request_number?: number }).number ??
            (item as { pull_request_number?: number }).pull_request_number,
        );
        if (Number.isFinite(n) && n > 0) pullRequestNumbers.push(n);
      }
    }
  }
  return { number, pullRequestNumbers };
}

/** List / find stack that includes this pull request number. */
export async function findGithubStackByPullRequest(input: {
  repoUrl: string;
  pullRequestNumber: number;
  token?: string;
}): Promise<GithubStackSummary | null> {
  const { owner, repo } = ownerRepoFromUrl(input.repoUrl);
  const result = await githubJson<unknown>({
    method: "GET",
    path: `/repos/${owner}/${repo}/stacks?pull_request=${input.pullRequestNumber}`,
    ...(input.token ? { token: input.token } : {}),
  });
  if (!result.ok) {
    if (result.status === 404) return null;
    throw new Error(
      `GitHub stacks list failed (${result.status}): ${result.text.slice(0, 200)}`,
    );
  }
  const data = result.data;
  const list = Array.isArray(data)
    ? data
    : data && typeof data === "object" && Array.isArray((data as { stacks?: unknown }).stacks)
      ? ((data as { stacks: unknown[] }).stacks)
      : data
        ? [data]
        : [];
  for (const item of list) {
    const parsed = parseStackPayload(item);
    if (parsed) return parsed;
  }
  return null;
}

/** Create a stack from bottom → top PR numbers (base chain must already be valid). */
export async function createGithubStack(input: {
  repoUrl: string;
  pullRequestNumbers: number[];
  token?: string;
}): Promise<GithubStackSummary> {
  if (input.pullRequestNumbers.length < 2) {
    throw new Error("GitHub stack requires at least 2 pull requests");
  }
  const { owner, repo } = ownerRepoFromUrl(input.repoUrl);
  const result = await githubJson<unknown>({
    method: "POST",
    path: `/repos/${owner}/${repo}/stacks`,
    body: { pull_requests: input.pullRequestNumbers },
    ...(input.token ? { token: input.token } : {}),
  });
  if (!result.ok) {
    throw new Error(
      `GitHub create stack failed (${result.status}): ${result.text.slice(0, 280)}`,
    );
  }
  const parsed = parseStackPayload(result.data);
  if (!parsed) {
    throw new Error("GitHub create stack returned no stack number");
  }
  log.info("github-stacks", "Created GitHub stack", {
    stack: parsed.number,
    prs: parsed.pullRequestNumbers,
  });
  return parsed;
}

/** Append PRs onto the top of an existing stack (first new base must match current tip head). */
export async function addPullRequestsToGithubStack(input: {
  repoUrl: string;
  stackNumber: number;
  pullRequestNumbers: number[];
  token?: string;
}): Promise<GithubStackSummary> {
  if (input.pullRequestNumbers.length < 1) {
    throw new Error("addPullRequestsToGithubStack requires at least one PR");
  }
  const { owner, repo } = ownerRepoFromUrl(input.repoUrl);
  const result = await githubJson<unknown>({
    method: "POST",
    path: `/repos/${owner}/${repo}/stacks/${input.stackNumber}/add`,
    body: { pull_requests: input.pullRequestNumbers },
    ...(input.token ? { token: input.token } : {}),
  });
  if (!result.ok) {
    throw new Error(
      `GitHub stack add failed (${result.status}): ${result.text.slice(0, 280)}`,
    );
  }
  const parsed = parseStackPayload(result.data) ?? {
    number: input.stackNumber,
    pullRequestNumbers: input.pullRequestNumbers,
  };
  log.info("github-stacks", "Extended GitHub stack", {
    stack: parsed.number,
    added: input.pullRequestNumbers,
  });
  return parsed;
}

export async function ensureGithubStackForLayers(input: {
  repoUrl: string;
  /** Bottom → top PR URLs already opened with correct base chain. */
  prUrls: string[];
  existingStackNumber?: number;
  token?: string;
}): Promise<GithubStackSummary | null> {
  const numbers = input.prUrls
    .map((url) => parsePullRequestUrl(url)?.number)
    .filter((n): n is number => typeof n === "number");
  if (numbers.length < 2) return null;

  if (input.existingStackNumber) {
    const known = await findGithubStackByPullRequest({
      repoUrl: input.repoUrl,
      pullRequestNumber: numbers[numbers.length - 1]!,
      ...(input.token ? { token: input.token } : {}),
    });
    if (known?.number === input.existingStackNumber) {
      const missing = numbers.filter((n) => !known.pullRequestNumbers.includes(n));
      if (missing.length === 0) return known;
      return addPullRequestsToGithubStack({
        repoUrl: input.repoUrl,
        stackNumber: input.existingStackNumber,
        pullRequestNumbers: missing,
        ...(input.token ? { token: input.token } : {}),
      });
    }
    return addPullRequestsToGithubStack({
      repoUrl: input.repoUrl,
      stackNumber: input.existingStackNumber,
      pullRequestNumbers: [numbers[numbers.length - 1]!],
      ...(input.token ? { token: input.token } : {}),
    });
  }

  const existing = await findGithubStackByPullRequest({
    repoUrl: input.repoUrl,
    pullRequestNumber: numbers[0]!,
    ...(input.token ? { token: input.token } : {}),
  });
  if (existing) {
    const missing = numbers.filter((n) => !existing.pullRequestNumbers.includes(n));
    if (missing.length === 0) return existing;
    return addPullRequestsToGithubStack({
      repoUrl: input.repoUrl,
      stackNumber: existing.number,
      pullRequestNumbers: missing,
      ...(input.token ? { token: input.token } : {}),
    });
  }

  return createGithubStack({
    repoUrl: input.repoUrl,
    pullRequestNumbers: numbers,
    ...(input.token ? { token: input.token } : {}),
  });
}
