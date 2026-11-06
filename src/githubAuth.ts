import { execFileSync } from "node:child_process";

/**
 * Resolve a GitHub API token.
 * 1) Explicit preferred (callers / tests)
 * 2) `GITHUB_TOKEN` env — machine-level PAT for the GitHub Issues tracker (and other GitHub API)
 * 3) `gh auth token` for local CLI login
 */
export function resolveGithubToken(preferred?: string): string {
  const fromArg = preferred?.trim();
  if (fromArg) return fromArg;

  const fromEnv = process.env.GITHUB_TOKEN?.trim();
  if (fromEnv) return fromEnv;

  try {
    const token = execFileSync("gh", ["auth", "token"], {
      encoding: "utf8",
      env: { ...process.env, GITHUB_TOKEN: "" },
    }).trim();
    if (token) return token;
  } catch {
    // fall through
  }

  throw new Error(
    "No GitHub auth: set GITHUB_TOKEN in .env or run `gh auth login`",
  );
}
