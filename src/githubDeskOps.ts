/**
 * GitHub ops for Notifier desk run-actions: fetch ticket, close PR, comment on PR.
 */
import type { Ticket } from "./ports.ts";
import { githubApiFetch, githubApiRest } from "./githubApi.ts";
import { resolveGithubToken } from "./githubAuth.ts";
import {
  type GithubIssue,
  issueToTicket,
  parseOwnerRepo,
  githubCodingRepoUrl,
} from "./githubTracker.ts";
import {
  parseGithubTicketId,
  parseLegacyGhTicketId,
} from "./githubTicketId.ts";
import { getEffectiveSettings } from "./workspace.ts";
import { isGitHubPrUrl } from "./postPrAutomatedCap.ts";

export function parseTicketNumber(ticketId: string): number | null {
  return (
    parseGithubTicketId(ticketId)?.number ??
    parseLegacyGhTicketId(ticketId) ??
    (() => {
      const m = ticketId.trim().match(/^(\d+)$/);
      if (!m) return null;
      const n = Number(m[1]);
      return Number.isFinite(n) && n > 0 ? n : null;
    })()
  );
}

export function parseGitHubPrUrl(
  url: string,
): { owner: string; repo: string; number: number } | null {
  const m = url
    .trim()
    .match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/i);
  if (!m) return null;
  return { owner: m[1]!, repo: m[2]!, number: Number(m[3]) };
}

/** First GitHub PR URL embedded in a job detail string (or the detail itself). */
export function resolvePrUrlFromJobDetail(
  detail: string | undefined,
): string | undefined {
  if (!detail?.trim()) return undefined;
  if (isGitHubPrUrl(detail.trim())) return detail.trim();
  const m = detail.match(
    /https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/\d+/i,
  );
  return m?.[0];
}

/** Fetch an open labeled issue by `owner/repo#N` (or legacy GH-N + codingRepoUrl). */
export async function fetchTicketById(input: {
  ticketId: string;
  ownerRepo?: string;
  label?: string;
  token?: string;
}): Promise<Ticket> {
  const canonical = parseGithubTicketId(input.ticketId);
  const settings = await getEffectiveSettings();
  let owner: string;
  let repo: string;
  let number: number;

  if (canonical) {
    owner = canonical.owner;
    repo = canonical.repo;
    number = canonical.number;
  } else {
    number = parseTicketNumber(input.ticketId) ?? 0;
    if (!number) throw new Error(`Invalid ticket id: ${input.ticketId}`);
    const ownerRepo =
      input.ownerRepo?.trim() || settings.codingRepoUrl.trim() || "";
    if (!ownerRepo) {
      throw new Error(
        `Ticket id must be owner/repo#N (got ${input.ticketId})`,
      );
    }
    ({ owner, repo } = parseOwnerRepo(ownerRepo));
  }

  const label = input.label ?? settings.trackerLabel?.trim() ?? "agent";
  const token = input.token ?? resolveGithubToken();

  const res = await githubApiFetch(
    `https://api.github.com/repos/${owner}/${repo}/issues/${number}`,
    { token },
  );
  if (!res.ok) {
    throw new Error(
      `GitHub issue ${owner}/${repo}#${number} ${res.status}: ${await res.text()}`,
    );
  }
  const issue = (await res.json()) as GithubIssue;
  if (issue.pull_request !== undefined) {
    throw new Error(`${owner}/${repo}#${number} is a pull request, not an issue`);
  }
  if (issue.state !== "open") {
    throw new Error(
      `Issue ${owner}/${repo}#${number} is ${issue.state}, not open`,
    );
  }
  if (label) {
    const names = (issue.labels ?? []).map((l) =>
      typeof l === "string" ? l : l.name,
    );
    if (!names.includes(label)) {
      throw new Error(
        `Issue ${owner}/${repo}#${number} is missing required label "${label}"`,
      );
    }
  }
  return issueToTicket({
    issue: {
      ...issue,
      html_url:
        issue.html_url ??
        `https://github.com/${owner}/${repo}/issues/${number}`,
    },
    repoUrl: githubCodingRepoUrl(`${owner}/${repo}`),
    owner,
    repo,
  });
}

export async function closePullRequest(input: {
  prUrl: string;
  token?: string;
}): Promise<{ prUrl: string; number: number }> {
  if (!isGitHubPrUrl(input.prUrl)) {
    throw new Error(`Not a GitHub PR URL: ${input.prUrl}`);
  }
  const parsed = parseGitHubPrUrl(input.prUrl);
  if (!parsed) throw new Error(`Cannot parse PR URL: ${input.prUrl}`);
  const result = await githubApiRest({
    method: "PATCH",
    path: `/repos/${parsed.owner}/${parsed.repo}/pulls/${parsed.number}`,
    body: { state: "closed" },
    token: input.token,
  });
  if (!result.ok) {
    throw new Error(
      `Close PR #${parsed.number} failed: ${result.status} ${result.text}`,
    );
  }
  return {
    prUrl: `https://github.com/${parsed.owner}/${parsed.repo}/pull/${parsed.number}`,
    number: parsed.number,
  };
}

/**
 * Open a PR with the factory GITHUB_TOKEN (or find an existing open PR for head).
 * Used when Cloud Agent finishes green but Cursor left autoCreatePR off / gh failed.
 */
export async function createPullRequest(input: {
  repoUrl: string;
  head: string;
  base: string;
  title: string;
  body: string;
  token?: string;
}): Promise<{ prUrl: string; number: number; created: boolean }> {
  const { owner, repo } = parseOwnerRepo(input.repoUrl);
  const head = input.head.trim().replace(/^refs\/heads\//, "");
  const base = input.base.trim().replace(/^refs\/heads\//, "");
  if (!head) throw new Error("createPullRequest requires head branch");
  if (!base) throw new Error("createPullRequest requires base branch");

  const existing = await githubApiRest({
    method: "GET",
    path: `/repos/${owner}/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${head}`)}&per_page=5`,
    token: input.token,
  });
  if (existing.ok && Array.isArray(existing.json) && existing.json[0]) {
    const row = existing.json[0] as { html_url?: string; number?: number };
    if (row.html_url && row.number) {
      return { prUrl: row.html_url, number: row.number, created: false };
    }
  }

  const created = await githubApiRest({
    method: "POST",
    path: `/repos/${owner}/${repo}/pulls`,
    body: {
      title: input.title.trim().slice(0, 200) || `Factory PR (${head})`,
      head,
      base,
      body: input.body.trim() || "_Opened by agent-sdlc._",
    },
    token: input.token,
  });
  if (!created.ok) {
    throw new Error(
      `Create PR failed: ${created.status} ${created.text.slice(0, 400)}`,
    );
  }
  const row = created.json as { html_url?: string; number?: number };
  if (!row.html_url || !row.number) {
    throw new Error("Create PR succeeded but response missing html_url/number");
  }
  return { prUrl: row.html_url, number: row.number, created: true };
}

export type OpenPullRequest = {
  prUrl: string;
  number: number;
  title: string;
  body: string;
  headRef: string;
  htmlUrl: string;
};

/** List open PRs for owner/repo (newest first, capped). */
export async function listOpenPullRequests(input: {
  owner: string;
  repo: string;
  token?: string;
  perPage?: number;
}): Promise<OpenPullRequest[]> {
  const perPage = Math.min(Math.max(input.perPage ?? 20, 1), 50);
  const result = await githubApiRest({
    method: "GET",
    path: `/repos/${input.owner}/${input.repo}/pulls?state=open&sort=updated&direction=desc&per_page=${perPage}`,
    token: input.token,
  });
  if (!result.ok || !Array.isArray(result.json)) return [];
  return (result.json as Array<Record<string, unknown>>)
    .map((row) => {
      const number = Number(row.number);
      const htmlUrl = String(row.html_url ?? "");
      const title = String(row.title ?? "");
      const body = String(row.body ?? "");
      const head = row.head as { ref?: string } | undefined;
      if (!Number.isFinite(number) || !htmlUrl) return null;
      return {
        prUrl: htmlUrl,
        number,
        title,
        body,
        headRef: head?.ref?.trim() || "",
        htmlUrl,
      } satisfies OpenPullRequest;
    })
    .filter((x): x is OpenPullRequest => x != null);
}

/**
 * Find the open PR that belongs to this ticket.
 * Prefer Fixes/Closes #N in title/body; else head branch containing the number;
 * else the sole open PR in the repo.
 */
function resolveTicketOwnerRepo(
  ticketId: string,
  repoUrl?: string,
): { owner: string; repo: string; number: number } | null {
  const parsed =
    parseGithubTicketId(ticketId) ??
    (() => {
      const n = parseTicketNumber(ticketId);
      if (!n || !repoUrl) return null;
      try {
        const { owner, repo } = parseOwnerRepo(repoUrl);
        return { owner, repo, number: n };
      } catch {
        return null;
      }
    })();
  return parsed;
}

export async function findOpenPrForTicket(input: {
  ticketId: string;
  repoUrl?: string;
  token?: string;
}): Promise<OpenPullRequest | null> {
  const parsed = resolveTicketOwnerRepo(input.ticketId, input.repoUrl);
  if (!parsed) return null;

  const open = await listOpenPullRequests({
    owner: parsed.owner,
    repo: parsed.repo,
    token: input.token,
  });
  return pickOpenPrForIssue(open, parsed.number);
}

/** Recently merged PR for this issue (sync when human says merged / task done). */
export async function findMergedPrForTicket(input: {
  ticketId: string;
  repoUrl?: string;
  token?: string;
}): Promise<OpenPullRequest | null> {
  const parsed = resolveTicketOwnerRepo(input.ticketId, input.repoUrl);
  if (!parsed) return null;

  const result = await githubApiRest({
    method: "GET",
    path: `/repos/${parsed.owner}/${parsed.repo}/pulls?state=closed&sort=updated&direction=desc&per_page=25`,
    token: input.token,
  });
  if (!result.ok || !Array.isArray(result.json)) return null;

  const closed = (result.json as Array<Record<string, unknown>>)
    .filter((row) => row.merged_at)
    .map((row) => {
      const number = Number(row.number);
      const htmlUrl = String(row.html_url ?? "");
      const title = String(row.title ?? "");
      const body = String(row.body ?? "");
      const head = row.head as { ref?: string } | undefined;
      if (!Number.isFinite(number) || !htmlUrl) return null;
      return {
        prUrl: htmlUrl,
        number,
        title,
        body,
        headRef: head?.ref?.trim() || "",
        htmlUrl,
      } satisfies OpenPullRequest;
    })
    .filter((x): x is OpenPullRequest => x != null);

  return pickOpenPrForIssue(closed, parsed.number);
}

/** Pure matcher — prefer Fixes #N, then head branch, then sole open PR. */
export function pickOpenPrForIssue(
  open: OpenPullRequest[],
  issueNumber: number,
): OpenPullRequest | null {
  if (open.length === 0) return null;
  const n = issueNumber;
  const closesRe = new RegExp(
    `\\b(?:fixes|closes|resolves)\\s+#${n}\\b`,
    "i",
  );
  const byClosing = open.find(
    (pr) => closesRe.test(pr.title) || closesRe.test(pr.body),
  );
  if (byClosing) return byClosing;

  const headNeedle = `luckzone-${n}`;
  const byHead = open.find((pr) => {
    const ref = pr.headRef.toLowerCase();
    return ref.includes(headNeedle) || ref.includes(`issue-${n}`);
  });
  if (byHead) return byHead;

  const looseHead = open.find((pr) => pr.headRef.includes(String(n)));
  if (looseHead) return looseHead;

  if (open.length === 1) return open[0]!;
  return null;
}

export type PullRequestMeta = OpenPullRequest & { merged: boolean };

/** Fetch one PR by number — used when the human pastes a GitHub pull URL. */
export async function fetchPullRequest(input: {
  owner: string;
  repo: string;
  number: number;
  token?: string;
}): Promise<PullRequestMeta | null> {
  const result = await githubApiRest({
    method: "GET",
    path: `/repos/${input.owner}/${input.repo}/pulls/${input.number}`,
    token: input.token,
  });
  if (!result.ok) return null;
  const row = result.json as Record<string, unknown>;
  const htmlUrl = String(row.html_url ?? "");
  const number = Number(row.number);
  const title = String(row.title ?? "");
  const body = String(row.body ?? "");
  const head = row.head as { ref?: string } | undefined;
  if (!htmlUrl || !Number.isFinite(number)) return null;
  return {
    prUrl: htmlUrl,
    number,
    title,
    body,
    headRef: head?.ref?.trim() || "",
    htmlUrl,
    merged: Boolean(row.merged_at),
  };
}

export async function commentOnPullRequest(input: {
  prUrl: string;
  body: string;
  token?: string;
}): Promise<{ prUrl: string; number: number }> {
  if (!isGitHubPrUrl(input.prUrl)) {
    throw new Error(`Not a GitHub PR URL: ${input.prUrl}`);
  }
  const parsed = parseGitHubPrUrl(input.prUrl);
  if (!parsed) throw new Error(`Cannot parse PR URL: ${input.prUrl}`);
  const text = input.body.trim();
  if (!text) throw new Error("PR comment body is empty");
  const result = await githubApiRest({
    method: "POST",
    path: `/repos/${parsed.owner}/${parsed.repo}/issues/${parsed.number}/comments`,
    body: { body: text },
    token: input.token,
  });
  if (!result.ok) {
    throw new Error(
      `Comment on PR #${parsed.number} failed: ${result.status} ${result.text}`,
    );
  }
  return {
    prUrl: `https://github.com/${parsed.owner}/${parsed.repo}/pull/${parsed.number}`,
    number: parsed.number,
  };
}
