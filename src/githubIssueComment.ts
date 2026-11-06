/**
 * Post a short progress note on a GitHub issue (e.g. when a PR opens).
 * Only used for GH-N tickets from the GitHub Issues tracker.
 */
import { githubApiFetch } from "./githubApi.ts";
import { resolveGithubToken } from "./githubAuth.ts";
import { parseOwnerRepo } from "./githubTracker.ts";

/** `GH-4` → 4 */
export function githubIssueNumber(ticketId: string): number | null {
  const match = ticketId.match(/^GH-(\d+)$/i);
  return match ? Number(match[1]) : null;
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
  const number = githubIssueNumber(ticketId);
  if (number === null) {
    return { commented: false, detail: "not a GH-N ticket" };
  }

  const path = repoUrl
    .replace(/^https?:\/\/github\.com\//, "")
    .replace(/\.git$/, "")
    .replace(/\/$/, "");
  const { owner, repo } = parseOwnerRepo(path);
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
