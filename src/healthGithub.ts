/**
 * GitHub writes for the nightly check. Callers decide whether a night may use them.
 */
import { githubApiRest } from "./githubApi.ts";
import type { HealthIssue, OpenedIssue } from "./healthCheck.ts";
import { ticketIdFromIssueUrl } from "./healthCheck.ts";

function ownerRepo(repo: string): { owner: string; repo: string } | null {
  const match = repo.trim().replace(/\.git$/, "").match(/([^/\s]+)\/([^/\s]+)$/);
  if (!match) return null;
  return { owner: match[1]!, repo: match[2]! };
}

export async function openHealthIssue(issue: HealthIssue): Promise<OpenedIssue | { error: string }> {
  const parsed = ownerRepo(issue.repo);
  if (!parsed) return { error: `No GitHub repo in ${issue.repo}` };
  const path = `/repos/${parsed.owner}/${parsed.repo}/issues`;
  let result = await githubApiRest({
    method: "POST",
    path,
    body: { title: issue.title, body: issue.body, labels: issue.labels },
  });
  if (!result.ok && result.status === 422) {
    result = await githubApiRest({
      method: "POST",
      path,
      body: { title: issue.title, body: issue.body },
    });
  }
  if (!result.ok) return { error: `GitHub did not open the issue (${result.status}).` };
  const url = (result.json as { html_url?: string } | null)?.html_url;
  const ticketId = url ? ticketIdFromIssueUrl(url) : null;
  if (!url || !ticketId) return { error: "GitHub returned no issue URL." };
  return { url, ticketId };
}

export async function closeCanaryOnGithub(input: {
  issueUrl: string;
  prUrl?: string;
}): Promise<{ ok: boolean; detail: string }> {
  const issue = input.issueUrl.match(/github\.com\/([^/\s]+)\/([^/\s]+)\/issues\/(\d+)/i);
  if (!issue) return { ok: false, detail: "Canary issue URL is not a GitHub issue." };
  const closedIssue = await githubApiRest({
    method: "PATCH",
    path: `/repos/${issue[1]}/${issue[2]}/issues/${issue[3]}`,
    body: { state: "closed" },
  });
  if (!closedIssue.ok) {
    return { ok: false, detail: `Could not close the canary issue (${closedIssue.status}).` };
  }
  const pr = input.prUrl?.match(/github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)/i);
  if (!pr) return { ok: true, detail: "Closed the issue. No pull request URL was on the job." };
  const closedPr = await githubApiRest({
    method: "PATCH",
    path: `/repos/${pr[1]}/${pr[2]}/pulls/${pr[3]}`,
    body: { state: "closed" },
  });
  if (!closedPr.ok) {
    return { ok: false, detail: `Closed the issue. Could not close the pull request (${closedPr.status}).` };
  }
  return { ok: true, detail: "Closed the canary pull request and issue." };
}
