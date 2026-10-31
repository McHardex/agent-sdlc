/**
 * TrackerPort backed by GitHub Issues.
 * Coding repo always comes from the issue’s own repository (html_url / search hit),
 * never from a global TRACKER_REPO_URL lock.
 */
import type { Ticket, TrackerPort } from "./ports.ts";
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

/** Pull optional design keys from issue body or a Figma URL. */
export function parseDesignRefs(body: string): {
  designFileKey?: string;
  designNodeId?: string;
} {
  const fileKey =
    body.match(/^\s*designFileKey:\s*(\S+)/im)?.[1] ??
    body.match(
      /figma\.com\/(?:design|file)\/([a-zA-Z0-9]+)/,
    )?.[1];
  const nodeId =
    body.match(/^\s*designNodeId:\s*(\S+)/im)?.[1] ??
    body.match(/[?&]node-id=([^&\s]+)/)?.[1]?.replace(/-/g, ":");

  return {
    ...(fileKey ? { designFileKey: fileKey } : {}),
    ...(nodeId ? { designNodeId: nodeId } : {}),
  };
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
    ...parseDesignRefs(body),
  };
}

export function canUseGithubTracker(): boolean {
  try {
    resolveGithubToken();
    return true;
  } catch {
    return Boolean(process.env.GITHUB_TOKEN?.trim());
  }
}

/**
 * Default tracker: search open issues with the agent label across every repo
 * the token can see. Each ticket’s repoUrl comes from that issue’s repository.
 */
export function createGitHubLabeledIssuesTracker({
  label = "agent",
  token,
  fetchImpl = fetch,
}: {
  label?: string;
  token?: string;
  fetchImpl?: typeof fetch;
} = {}): TrackerPort {
  return {
    async listAssigned() {
      const auth = token ?? resolveGithubToken();
      const q = `label:${label} is:issue is:open`;
      const params = new URLSearchParams({
        q,
        per_page: "50",
        sort: "updated",
      });
      const res = await fetchImpl(
        `https://api.github.com/search/issues?${params}`,
        {
          headers: {
            Authorization: `Bearer ${auth}`,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
          },
        },
      );
      if (!res.ok) {
        throw new Error(
          `GitHub search issues API ${res.status}: ${await res.text()}`,
        );
      }

      const data = (await res.json()) as { items?: GithubIssue[] };
      return (data.items ?? [])
        .filter((issue) => issue.pull_request === undefined)
        .map((issue) => issueToTicket({ issue }));
    },
  };
}

/**
 * Single-repo Issues list (tests / narrow demos). Prefer labeled search in prod.
 * repoUrl on each ticket still comes from that repo’s context, not a separate env.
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

      const res = await fetchImpl(
        `https://api.github.com/repos/${owner}/${repo}/issues?${params}`,
        {
          headers: {
            Authorization: `Bearer ${auth}`,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
          },
        },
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
