/**
 * TrackerPort backed by GitHub Issues.
 * Production binding uses one workspace coding repo (`codingRepoUrl` / `TRACKER_DEFAULT_REPO_URL`).
 * Each ticket’s repoUrl still comes from that issue’s repository context.
 */
import type { Ticket, TrackerPort } from "./ports.ts";
import { githubApiFetch } from "./githubApi.ts";
import { resolveGithubToken } from "./githubAuth.ts";

export type GithubIssue = {
  number: number;
  title: string;
  body: string | null;
  state: string;
  html_url?: string;
  repository_url?: string;
  labels: Array<{ name: string } | string>;
  /** Present when the Issues API row is actually a pull request. */
  pull_request?: unknown;
};

export function parseOwnerRepo(repo: string): { owner: string; repo: string } {
  const cleaned = repo
    .trim()
    .replace(/^https?:\/\/github\.com\//, "")
    .replace(/\.git$/, "")
    .replace(/\/$/, "");
  const [owner, name] = cleaned.split("/");
  if (!owner || !name) {
    throw new Error(`GitHub owner/name required, got: ${repo}`);
  }
  return { owner, repo: name };
}

/** `https://github.com/owner/repo.git` from an issue or PR html_url. */
export function repoUrlFromGithubHtmlUrl(
  htmlUrl: string | undefined,
): string | undefined {
  const match = htmlUrl?.match(
    /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:issues|pull)\//i,
  );
  return match ? `https://github.com/${match[1]}.git` : undefined;
}

export function githubCodingRepoUrl(ownerRepo: string): string {
  const { owner, repo } = parseOwnerRepo(ownerRepo);
  return `https://github.com/${owner}/${repo}.git`;
}

/**
 * Optional coding-repo hint in ticket text (mainly Jira — GitHub has the repo on the issue).
 * Examples: `repoUrl: https://github.com/acme/app.git` or `repo: acme/app`
 */
export function codingRepoFromTicketText(body: string): string | undefined {
  const fromUrl = body.match(/^\s*repoUrl:\s*(\S+)/im)?.[1]?.replace(/\/$/, "");
  if (fromUrl) {
    return fromUrl.endsWith(".git") ? fromUrl : `${fromUrl}.git`;
  }
  const short = body.match(/^\s*repo:\s*([^\s/]+\/[^\s/#]+)/im)?.[1];
  if (short) return githubCodingRepoUrl(short);
  return undefined;
}

export function issueToTicket({
  issue,
  repoUrl,
  owner,
  repo,
  idPrefix = "GH",
}: {
  issue: GithubIssue;
  /** Prefer omitting — derived from issue.html_url when possible. */
  repoUrl?: string;
  owner?: string;
  repo?: string;
  idPrefix?: string;
}): Ticket {
  const body = issue.body ?? "";
  const fromHtml = repoUrlFromGithubHtmlUrl(issue.html_url);
  let resolvedOwner = owner;
  let resolvedRepo = repo;
  let resolvedRepoUrl = repoUrl || fromHtml;

  if (!resolvedRepoUrl && issue.repository_url) {
    const m = issue.repository_url.match(/repos\/([^/]+\/[^/]+)$/);
    if (m) resolvedRepoUrl = githubCodingRepoUrl(m[1]);
  }

  if (resolvedRepoUrl && (!resolvedOwner || !resolvedRepo)) {
    try {
      const parsed = parseOwnerRepo(resolvedRepoUrl);
      resolvedOwner = resolvedOwner ?? parsed.owner;
      resolvedRepo = resolvedRepo ?? parsed.repo;
    } catch {
      // keep unset
    }
  }

  if (!resolvedRepoUrl) {
    throw new Error(
      `Cannot derive coding repo for issue #${issue.number} — missing html_url/repository`,
    );
  }

  const url =
    issue.html_url ??
    (resolvedOwner && resolvedRepo
      ? `https://github.com/${resolvedOwner}/${resolvedRepo}/issues/${issue.number}`
      : undefined);
  return {
    id: `${idPrefix}-${issue.number}`,
    title: issue.title,
    body: body || issue.title,
    repoUrl: resolvedRepoUrl,
    ...(url ? { url } : {}),
  };
}

/** True when GITHUB_TOKEN is set, an explicit token is passed, or `gh auth` works. */
export function canUseGithubTracker(preferredToken?: string): boolean {
  if (preferredToken?.trim()) return true;
  if (process.env.GITHUB_TOKEN?.trim()) return true;
  try {
    resolveGithubToken();
    return true;
  } catch {
    return false;
  }
}

/**
 * Single workspace coding repo — open labeled issues only (production binding via resolveTrackerPort).
 * repoUrl on each ticket comes from that repo’s context, not a separate env.
 */
export function createGitHubIssuesTracker({
  ownerRepo,
  label = "agent",
  token,
  fetchImpl = fetch,
}: {
  ownerRepo: string;
  /** Only open issues with this label. Empty string = all open issues. */
  label?: string;
  token?: string;
  fetchImpl?: typeof fetch;
}): TrackerPort {
  const { owner, repo } = parseOwnerRepo(ownerRepo);
  const repoUrl = githubCodingRepoUrl(ownerRepo);

  return {
    async listAssigned() {
      const auth = token ?? resolveGithubToken();
      const params = new URLSearchParams({
        state: "open",
        per_page: "50",
      });
      if (label) params.set("labels", label);

      const res = await githubApiFetch(
        `https://api.github.com/repos/${owner}/${repo}/issues?${params}`,
        { token: auth, fetchImpl },
      );
      if (!res.ok) {
        throw new Error(
          `GitHub issues API ${res.status}: ${await res.text()}`,
        );
      }

      const issues = (await res.json()) as GithubIssue[];
      return issues
        .filter((issue) => issue.pull_request === undefined)
        .map((issue) =>
          issueToTicket({
            issue: {
              ...issue,
              html_url:
                issue.html_url ??
                `https://github.com/${owner}/${repo}/issues/${issue.number}`,
            },
            repoUrl,
            owner,
            repo,
          }),
        );
    },
  };
}
