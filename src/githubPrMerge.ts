/**
 * Read whether an open PR has merge conflicts with its base branch.
 * GitHub often returns mergeable=null while computing — callers may retry.
 *
 * Return value contract:
 * - `PrMergeState` — live GitHub snapshot
 * - `null` — PR is gone (404) or URL is unusable / hermetic placeholder
 * - **throws** — auth missing or API error (NOT the same as gone; callers must
 *   leave watches alone, not write `pr_closed`)
 */
import { resolveGithubToken } from "./githubAuth.ts";
import { parsePullRequestUrl } from "./githubCi.ts";
import { log } from "./log.ts";

export type PrMergeState = {
  prUrl: string;
  number: number;
  /** open | closed (merged counts as closed) */
  state: "open" | "closed";
  draft: boolean;
  merged: boolean;
  title: string;
  /** null = GitHub has not computed yet */
  mergeable: boolean | null;
  /** GitHub mergeable_state: clean | dirty | unstable | blocked | unknown | ... */
  mergeableState: string;
  headSha: string;
  baseSha: string;
  baseRef: string;
  conflicting: boolean;
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function getPullRequestMergeState({
  prUrl,
  token,
  fetchImpl = fetch,
}: {
  prUrl: string;
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<PrMergeState | null> {
  const parsed = parsePullRequestUrl(prUrl);
  if (!parsed) return null;
  // Hermetic / placeholder PRs — never hit GitHub.
  if (/github\.com\/example\b/i.test(prUrl)) return null;

  // Missing auth must throw — returning null would look like a deleted PR and
  // make reconcilePullRequests permanently close live watches.
  const auth = token?.trim() || resolveGithubToken();
  const { owner, repo, number } = parsed;
  const res = await fetchImpl(
    `https://api.github.com/repos/${owner}/${repo}/pulls/${number}`,
    {
      headers: {
        Authorization: `Bearer ${auth}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    },
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`GitHub PR merge API ${res.status}: ${await res.text()}`);
  }

  const pr = (await res.json()) as {
    state?: string;
    merged?: boolean;
    draft?: boolean;
    title?: string;
    mergeable: boolean | null;
    mergeable_state?: string;
    head?: { sha?: string };
    base?: { sha?: string; ref?: string };
  };

  const merged = Boolean(pr.merged);
  const state: "open" | "closed" =
    pr.state === "open" && !merged ? "open" : "closed";
  const mergeable = pr.mergeable ?? null;
  const mergeableState = (pr.mergeable_state ?? "unknown").toLowerCase();
  // Only open PRs are actionable — stale memory rows for merged PRs stay dirty forever.
  const conflicting =
    state === "open" &&
    (mergeable === false || mergeableState === "dirty");

  return {
    prUrl,
    number,
    state,
    draft: Boolean(pr.draft),
    merged,
    title: pr.title?.trim() || "",
    mergeable,
    mergeableState,
    headSha: pr.head?.sha ?? "",
    baseSha: pr.base?.sha ?? "",
    baseRef: pr.base?.ref ?? "main",
    conflicting,
  };
}

/**
 * Wait out GitHub's mergeable=null window, then return the best state we got.
 * Auth / API failures return null here so a just-opened PR is not failed for a
 * missing token — unlike reconcile, which must not treat null-as-gone on throw.
 */
export async function waitForPullRequestMergeState({
  prUrl,
  attempts = 5,
  delayMs = 2000,
  token,
  fetchImpl = fetch,
}: {
  prUrl: string;
  attempts?: number;
  delayMs?: number;
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<PrMergeState | null> {
  let last: PrMergeState | null = null;
  for (let i = 0; i < attempts; i++) {
    try {
      last = await getPullRequestMergeState({ prUrl, token, fetchImpl });
    } catch (error) {
      log.warn("merge", "Could not probe PR merge state — skipping conflict check", {
        prUrl,
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
    if (!last) return null;
    if (last.mergeable !== null) return last;
    if (i < attempts - 1) await sleep(delayMs);
  }
  return last;
}

/** Stable id for one conflict episode (same head+base pair). */
export function conflictSeenId(state: PrMergeState): string {
  const head = state.headSha.slice(0, 12) || "nohead";
  const base = state.baseSha.slice(0, 12) || "nobase";
  return `conflict:${state.number}:${head}@${base}`;
}

/**
 * Instruction for the coder — no "?" so rules-Jev stays ready_to_code.
 */
export function conflictFollowUpComment(state: PrMergeState): string {
  const base = state.baseRef || "main";
  return [
    `This pull request has merge conflicts with ${base} (mergeable_state=${state.mergeableState}).`,
    `Rebase onto ${base}, resolve every conflict, keep the intended change, and push to the same branch.`,
  ].join(" ");
}
