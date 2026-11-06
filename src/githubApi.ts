/**
 * Shared GitHub REST auth headers and GET helper.
 * Stacks API callers pass a newer X-GitHub-Api-Version when required.
 */
import { resolveGithubToken } from "./githubAuth.ts";

/** Default for Checks, issues, pulls — widely supported. */
export const GITHUB_API_VERSION = "2022-11-28";

/** GitHub Stacks REST — requires preview version. */
export const GITHUB_STACKS_API_VERSION = "2026-03-10";

export function githubApiHeaders(
  token: string,
  apiVersion: string = GITHUB_API_VERSION,
): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": apiVersion,
  };
}

/** Full URL fetch with shared auth headers. */
export async function githubApiFetch(
  url: string,
  init: RequestInit & {
    token?: string;
    apiVersion?: string;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<Response> {
  const {
    token,
    apiVersion,
    fetchImpl,
    headers: extraHeaders,
    ...rest
  } = init;
  const auth = token ?? resolveGithubToken();
  const headers = {
    ...githubApiHeaders(auth, apiVersion ?? GITHUB_API_VERSION),
    ...(extraHeaders as Record<string, string> | undefined),
  };
  return (fetchImpl ?? fetch)(url, { ...rest, headers });
}

/** Full URL GET — throws on non-2xx (CI and other strict callers). */
export async function githubApiGet<T>(
  url: string,
  token?: string,
  apiVersion?: string,
): Promise<T> {
  const res = await githubApiFetch(url, { token, apiVersion });
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
  }
  return (await res.json()) as T;
}

/** REST path under api.github.com — returns parsed body without throwing on 4xx/5xx. */
export async function githubApiRest(input: {
  method: string;
  path: string;
  body?: unknown;
  apiVersion?: string;
  token?: string;
}): Promise<{ ok: boolean; status: number; json: unknown; text: string }> {
  const res = await githubApiFetch(`https://api.github.com${input.path}`, {
    method: input.method,
    token: input.token,
    apiVersion: input.apiVersion ?? GITHUB_API_VERSION,
    headers: input.body ? { "Content-Type": "application/json" } : undefined,
    body: input.body ? JSON.stringify(input.body) : undefined,
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text.trim() ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json, text };
}
