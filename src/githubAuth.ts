import { execFileSync } from "node:child_process";

/** Prefer `gh` login (HA org repos). Env PAT is fallback only. */
export function resolveGithubToken(): string {
  try {
    const token = execFileSync("gh", ["auth", "token"], {
      encoding: "utf8",
      env: { ...process.env, GITHUB_TOKEN: "" },
    }).trim();
    if (token) return token;
  } catch {
    // fall through
  }

  const fromEnv = process.env.GITHUB_TOKEN?.trim();
  if (fromEnv) return fromEnv;

  throw new Error("No GitHub auth: run `gh auth login` or set GITHUB_TOKEN");
}

/** Same as resolveGithubToken, but undefined when neither gh nor GITHUB_TOKEN is available. */
export function tryResolveGithubToken(): string | undefined {
  try {
    return resolveGithubToken();
  } catch {
    return undefined;
  }
}
