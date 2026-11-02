/**
 * Read new human comments on an open PR (conversation + review threads).
 */
import { resolveGithubToken } from "./githubAuth.ts";
import { parsePullRequestUrl } from "./githubCi.ts";

export type GithubPrComment = {
  id: number;
  body: string;
  user: string;
  createdAt: string;
  /** issue = conversation; review = line comment; pr-review = submitted review body */
  kind: "issue" | "review" | "pr-review";
};

async function githubGet<T>({
  url,
  token,
  fetchImpl,
}: {
  url: string;
  token: string;
  fetchImpl: typeof fetch;
}): Promise<T> {
  const res = await fetchImpl(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (res.status === 404) {
    // Missing / inaccessible PR (demo URLs, other orgs, deleted branches).
    return [] as T;
  }
  if (!res.ok) {
    throw new Error(`GitHub reviews API ${res.status}: ${await res.text()}`);
  }
  return (await res.json()) as T;
}

/** Comments we (or GitHub bots) left — do not treat as human review work. */
export function isIgnorableReviewComment({
  body,
  user,
}: {
  body: string;
  user: string;
}): boolean {
  const u = user.toLowerCase();
  if (u.endsWith("[bot]") || u === "github-actions") return true;
  // Cursor Bugbot sometimes posts as login "cursor" (no [bot] suffix).
  if (u === "cursor" || /<!--\s*bugbot_/i.test(body) || /\bcursor bugbot\b/i.test(body)) {
    return true;
  }
  if (/^opened a pr for review/i.test(body.trim())) return true;
  if (/opened by agent-sdlc/i.test(body)) return true;
  return false;
}

export async function listPullRequestComments({
  prUrl,
  newerThan,
  token,
  fetchImpl = fetch,
}: {
  prUrl: string;
  /** Only comments strictly after this ISO timestamp (usually PR-open time). */
  newerThan?: string;
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<GithubPrComment[]> {
  const parsed = parsePullRequestUrl(prUrl);
  if (!parsed) return [];

  const auth = token ?? resolveGithubToken();
  const { owner, repo, number } = parsed;
  const base = `https://api.github.com/repos/${owner}/${repo}`;

  const [issueComments, reviewComments, reviews] = await Promise.all([
    githubGet<
      Array<{
        id: number;
        body: string;
        user?: { login?: string };
        created_at: string;
      }>
    >({
      url: `${base}/issues/${number}/comments?per_page=50`,
      token: auth,
      fetchImpl,
    }),
    githubGet<
      Array<{
        id: number;
        body: string;
        user?: { login?: string };
        created_at: string;
      }>
    >({
      url: `${base}/pulls/${number}/comments?per_page=50`,
      token: auth,
      fetchImpl,
    }),
    githubGet<
      Array<{
        id: number;
        body?: string | null;
        user?: { login?: string };
        submitted_at?: string | null;
        state?: string;
      }>
    >({
      url: `${base}/pulls/${number}/reviews?per_page=50`,
      token: auth,
      fetchImpl,
    }),
  ]);

  const mapped: GithubPrComment[] = [
    ...issueComments.map((c) => ({
      id: c.id,
      body: c.body ?? "",
      user: c.user?.login ?? "unknown",
      createdAt: c.created_at,
      kind: "issue" as const,
    })),
    ...reviewComments.map((c) => ({
      id: c.id,
      body: c.body ?? "",
      user: c.user?.login ?? "unknown",
      createdAt: c.created_at,
      kind: "review" as const,
    })),
    ...reviews
      .filter((r) => Boolean((r.body ?? "").trim()) && r.submitted_at)
      .map((r) => ({
        id: r.id,
        body: (r.body ?? "").trim(),
        user: r.user?.login ?? "unknown",
        createdAt: r.submitted_at as string,
        kind: "pr-review" as const,
      })),
  ];

  return mapped
    .filter((c) => !isIgnorableReviewComment(c))
    .filter((c) => !newerThan || c.createdAt > newerThan)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
