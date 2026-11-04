/**
 * Soft-fetch GitHub PR / issue titles + bodies for human digests.
 * Failures return undefined — briefing still sends without enrichment.
 */
import { resolveGithubToken } from "./githubAuth.ts";
import { githubIssueNumber } from "./githubIssueComment.ts";
import { parseOwnerRepo } from "./githubTracker.ts";

const GITHUB_GET_TIMEOUT_MS = Number(
  process.env.GITHUB_TITLE_TIMEOUT_MS?.trim() || 4_000,
);

async function githubGet(
  path: string,
  fetchImpl: typeof fetch,
): Promise<unknown | undefined> {
  let token: string;
  try {
    token = resolveGithubToken();
  } catch {
    return undefined;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), GITHUB_GET_TIMEOUT_MS);
  try {
    const res = await fetchImpl(`https://api.github.com${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: ctrl.signal,
    });
    if (!res.ok) return undefined;
    return res.json();
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPullRequestMeta(
  prUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ title?: string; body?: string } | undefined> {
  const match = prUrl.match(
    /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/i,
  );
  if (!match) return undefined;
  const [, owner, repo, number] = match;
  const data = (await githubGet(
    `/repos/${owner}/${repo}/pulls/${number}`,
    fetchImpl,
  )) as { title?: string; body?: string | null } | undefined;
  if (!data) return undefined;
  return {
    ...(data.title?.trim() ? { title: data.title.trim() } : {}),
    ...(data.body?.trim() ? { body: data.body.trim() } : {}),
  };
}

export async function fetchPullRequestTitle(
  prUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | undefined> {
  const meta = await fetchPullRequestMeta(prUrl, fetchImpl);
  return meta?.title;
}

export async function fetchIssueMeta(
  repoUrl: string,
  ticketId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ title?: string; body?: string } | undefined> {
  const number = githubIssueNumber(ticketId);
  if (number === null) return undefined;
  let owner: string;
  let repo: string;
  try {
    const path = repoUrl
      .replace(/^https?:\/\/github\.com\//, "")
      .replace(/\.git$/, "")
      .replace(/\/$/, "");
    ({ owner, repo } = parseOwnerRepo(path));
  } catch {
    return undefined;
  }
  const data = (await githubGet(
    `/repos/${owner}/${repo}/issues/${number}`,
    fetchImpl,
  )) as { title?: string; body?: string | null } | undefined;
  if (!data) return undefined;
  return {
    ...(data.title?.trim() ? { title: data.title.trim() } : {}),
    ...(data.body?.trim() ? { body: data.body.trim() } : {}),
  };
}

export async function fetchIssueTitle(
  repoUrl: string,
  ticketId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | undefined> {
  const meta = await fetchIssueMeta(repoUrl, ticketId, fetchImpl);
  return meta?.title;
}
