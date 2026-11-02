import { execFileSync } from "node:child_process";

export class GithubAuthError extends Error {
  constructor() {
    super("No GitHub auth: run `gh auth login` or set GITHUB_TOKEN");
    this.name = "GithubAuthError";
  }
}

export function isGithubAuthError(error: unknown): boolean {
  return (
    error instanceof GithubAuthError ||
    (error instanceof Error &&
      error.message.startsWith("No GitHub auth: run `gh auth login`"))
  );
}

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

  throw new GithubAuthError();
}
