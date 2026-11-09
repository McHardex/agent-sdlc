/**
 * Canonical GitHub ticket ids: `owner/repo#N`.
 * Legacy `GH-N` only for migration when repoUrl is known.
 */

const CANONICAL =
  /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d{1,7})$/;
const LEGACY_GH = /^GH-(\d{1,7})$/i;

function ownerRepoFromUrl(repoUrl: string): { owner: string; repo: string } {
  const cleaned = repoUrl
    .trim()
    .replace(/^https?:\/\/github\.com\//, "")
    .replace(/\.git$/, "")
    .replace(/\/$/, "");
  const [owner, repo] = cleaned.split("/");
  if (!owner || !repo) throw new Error(`bad repoUrl: ${repoUrl}`);
  return { owner, repo };
}

export function githubTicketId(
  owner: string,
  repo: string,
  number: number,
): string {
  return `${owner}/${repo}#${number}`;
}

export function parseGithubTicketId(
  ticketId: string,
): { owner: string; repo: string; number: number } | null {
  const m = ticketId.trim().match(CANONICAL);
  if (!m) return null;
  const number = Number(m[2]);
  if (!Number.isFinite(number) || number < 1) return null;
  return { owner: m[1]!.split("/")[0]!, repo: m[1]!.split("/")[1]!, number };
}

/** `owner/repo` prefix from a canonical ticket id. */
export function githubTicketRepoKey(ticketId: string): string | null {
  const parsed = parseGithubTicketId(ticketId);
  return parsed ? `${parsed.owner}/${parsed.repo}` : null;
}

export function parseLegacyGhTicketId(ticketId: string): number | null {
  const m = ticketId.trim().match(LEGACY_GH);
  if (!m) return null;
  const number = Number(m[1]);
  return Number.isFinite(number) && number >= 1 ? number : null;
}

/** Issue number from canonical or legacy GH-N. */
export function githubIssueNumberFromTicketId(ticketId: string): number | null {
  return (
    parseGithubTicketId(ticketId)?.number ??
    parseLegacyGhTicketId(ticketId)
  );
}

/**
 * Prefer canonical id; upgrade `GH-N` when repoUrl is known.
 * Returns original id when upgrade is impossible.
 */
export function canonicalizeGithubTicketId(
  ticketId: string,
  repoUrl?: string,
): string {
  const trimmed = ticketId.trim();
  if (parseGithubTicketId(trimmed)) return trimmed;
  const legacy = parseLegacyGhTicketId(trimmed);
  if (legacy === null || !repoUrl?.trim()) return trimmed;
  try {
    const { owner, repo } = ownerRepoFromUrl(repoUrl);
    return githubTicketId(owner, repo, legacy);
  } catch {
    return trimmed;
  }
}

export function isCanonicalGithubTicketId(ticketId: string): boolean {
  return parseGithubTicketId(ticketId) !== null;
}

/** Real tracker tickets: owner/repo#N, legacy GH-N, or Jira KEY-N. */
export function isRealTrackerTicketId(ticketId: string): boolean {
  const id = ticketId.trim();
  if (parseGithubTicketId(id) || parseLegacyGhTicketId(id)) return true;
  return /^[A-Z][A-Z0-9]{1,9}-\d{1,5}$/.test(id);
}
