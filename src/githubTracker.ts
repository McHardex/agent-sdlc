/**
 * TrackerPort backed by GitHub Issues on one repo.
 * Label filter keeps the worker from picking up every open issue.
 */
import type { Ticket, TrackerPort } from "./ports.ts";
import { resolveGithubToken } from "./githubAuth.ts";

export type GithubIssue = {
  number: number;
  title: string;
  body: string | null;
  state: string;
  html_url?: string;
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
    throw new Error(`TRACKER_REPO must be owner/name, got: ${repo}`);
  }
  return { owner, repo: name };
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

export function issueToTicket({
  issue,
  repoUrl,
  owner,
  repo,
  idPrefix = "GH",
}: {
  issue: GithubIssue;
  repoUrl: string;
  owner?: string;
  repo?: string;
  idPrefix?: string;
}): Ticket {
  const body = issue.body ?? "";
  const url =
    issue.html_url ??
    (owner && repo
      ? `https://github.com/${owner}/${repo}/issues/${issue.number}`
      : undefined);
  return {
    id: `${idPrefix}-${issue.number}`,
    title: issue.title,
    body: body || issue.title,
    repoUrl,
    ...(url ? { url } : {}),
    ...parseDesignRefs(body),
  };
}

export function createGitHubIssuesTracker({
  ownerRepo,
  repoUrl,
  label = "agent",
  token,
  fetchImpl = fetch,
}: {
  ownerRepo: string;
  repoUrl: string;
  /** Only open issues with this label. Empty string = all open issues. */
  label?: string;
  token?: string;
  fetchImpl?: typeof fetch;
}): TrackerPort {
  const { owner, repo } = parseOwnerRepo(ownerRepo);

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
      // Issues API also returns pull requests — skip those.
      return issues
        .filter((issue) => issue.pull_request === undefined)
        .map((issue) =>
          issueToTicket({ issue, repoUrl, owner, repo }),
        );
    },
  };
}
