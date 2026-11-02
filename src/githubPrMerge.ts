/**
 * Read whether an open PR has merge conflicts with its base branch.
 * GitHub often returns mergeable=null while computing — callers may retry.
 */
import { resolveGithubToken } from "./githubAuth.ts";
import { parsePullRequestUrl } from "./githubCi.ts";

/** Distinguishes a real 404 from auth/API failures (which throw). */
export type PullRequestMergeLookup =
  | { kind: "found"; state: PrMergeState }
  | { kind: "not_found" };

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
}): Promise<PullRequestMergeLookup> {
  const parsed = parsePullRequestUrl(prUrl);
  if (!parsed) return { kind: "not_found" };

  const auth = token ?? resolveGithubToken();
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
  if (res.status === 404) return { kind: "not_found" };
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
    kind: "found",
    state: {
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
    },
  };
}

export function mergeStateFromLookup(
  lookup: PullRequestMergeLookup,
): PrMergeState | null {
  return lookup.kind === "found" ? lookup.state : null;
}

/** Wait out GitHub's mergeable=null window, then return the best state we got. */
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
    const lookup = await getPullRequestMergeState({ prUrl, token, fetchImpl });
    if (lookup.kind === "not_found") return null;
    last = lookup.state;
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
