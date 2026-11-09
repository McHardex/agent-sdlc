/**
 * Read new human comments on an open PR (conversation + review threads).
 * Uses If-None-Match / ETag so quiet PRs skip re-download.
 */
import { githubApiFetch } from "./githubApi.ts";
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

/** Process-local ETags — first poll after restart is always a full GET. */
const etagByUrl = new Map<string, string>();

async function githubGetList<T>({
  url,
  token,
  fetchImpl,
}: {
  url: string;
  token: string;
  fetchImpl: typeof fetch;
}): Promise<T[]> {
  const headers: Record<string, string> = {};
  const cached = etagByUrl.get(url);
  if (cached) headers["If-None-Match"] = cached;

  const res = await githubApiFetch(url, { token, fetchImpl, headers });
  if (res.status === 304) {
    return [];
  }
  if (res.status === 404) {
    etagByUrl.delete(url);
    return [];
  }
  if (!res.ok) {
    throw new Error(`GitHub reviews API ${res.status}: ${await res.text()}`);
  }
  const etag = res.headers.get("etag");
  if (etag) etagByUrl.set(url, etag);
  return (await res.json()) as T[];
}

/** True when the login looks like an automated reviewer (Bugbot, bots, Actions). */
export function isBotCommenter(user: string): boolean {
  const u = user.toLowerCase().trim();
  if (!u) return false;
  if (u.endsWith("[bot]") || u === "github-actions") return true;
  // Cursor Bugbot sometimes posts as login "cursor" (no [bot] suffix).
  if (u === "cursor" || u === "cursor[bot]") return true;
  return false;
}

/**
 * Comments we should never wake the review worker for:
 * factory self-notices, empty noise, dependency bump bots.
 * Review bots (Bugbot / cursor) are NOT ignored — Judge judges them with PR context.
 */
export function isIgnorableReviewComment({
  body,
  user,
}: {
  body: string;
  user: string;
}): boolean {
  const u = user.toLowerCase();
  // Factory / agent notices on the PR.
  if (/^opened a pr for review/i.test(body.trim())) return true;
  if (/opened by agent-sdlc/i.test(body)) return true;
  // Dependency / CI bots — not code-review findings for our coder.
  if (u === "github-actions") return true;
  if (/dependabot/i.test(u) || /renovate/i.test(u)) return true;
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
    githubGetList<{
      id: number;
      body: string;
      user?: { login?: string };
      created_at: string;
    }>({
      url: `${base}/issues/${number}/comments?per_page=50`,
      token: auth,
      fetchImpl,
    }),
    githubGetList<{
      id: number;
      body: string;
      user?: { login?: string };
      created_at: string;
    }>({
      url: `${base}/pulls/${number}/comments?per_page=50`,
      token: auth,
      fetchImpl,
    }),
    githubGetList<{
      id: number;
      body?: string | null;
      user?: { login?: string };
      submitted_at?: string | null;
      state?: string;
    }>({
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
