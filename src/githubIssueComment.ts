/**
 * Post a short progress note on a GitHub issue (e.g. when a PR opens).
 * Ticket ids: `owner/repo#N` (canonical) or legacy `GH-N` with repoUrl.
 */
import { githubApiFetch } from "./githubApi.ts";
import { resolveGithubToken } from "./githubAuth.ts";
import { parseOwnerRepo } from "./githubTracker.ts";
import {
  githubIssueNumberFromTicketId,
  parseGithubTicketId,
} from "./githubTicketId.ts";

/** Issue number from `owner/repo#N` or legacy `GH-N`. */
export function githubIssueNumber(ticketId: string): number | null {
  return githubIssueNumberFromTicketId(ticketId);
}

export async function commentOnGithubIssue({
  repoUrl,
  ticketId,
  body,
  token,
  fetchImpl = fetch,
}: {
  repoUrl: string;
  ticketId: string;
  body: string;
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ commented: boolean; detail: string }> {
  const canonical = parseGithubTicketId(ticketId);
  let owner: string;
  let repo: string;
  let number: number;

  if (canonical) {
    owner = canonical.owner;
    repo = canonical.repo;
    number = canonical.number;
  } else {
    const n = githubIssueNumberFromTicketId(ticketId);
    if (n === null) {
      return { commented: false, detail: "not a GitHub ticket id" };
    }
    number = n;
    const path = repoUrl
      .replace(/^https?:\/\/github\.com\//, "")
      .replace(/\.git$/, "")
      .replace(/\/$/, "");
    ({ owner, repo } = parseOwnerRepo(path));
  }

  const auth = token ?? resolveGithubToken();

  const res = await githubApiFetch(
    `https://api.github.com/repos/${owner}/${repo}/issues/${number}/comments`,
    {
      method: "POST",
      token: auth,
      fetchImpl,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body }),
    },
  );

  if (!res.ok) {
    throw new Error(
      `GitHub issue comment ${res.status}: ${await res.text()}`,
    );
  }

  return {
    commented: true,
    detail: `commented on ${owner}/${repo}#${number}`,
  };
}
