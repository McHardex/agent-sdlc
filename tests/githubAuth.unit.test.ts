import { afterEach, describe, expect, it } from "vitest";
import { resolveGithubToken } from "../src/githubAuth.ts";

describe("resolveGithubToken", () => {
  const prevGithub = process.env.GITHUB_TOKEN;
  const prevTracker = process.env.TRACKER_API_TOKEN;

  afterEach(() => {
    if (prevGithub === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = prevGithub;
    if (prevTracker === undefined) delete process.env.TRACKER_API_TOKEN;
    else process.env.TRACKER_API_TOKEN = prevTracker;
  });

  it("prefers an explicit token argument", () => {
    process.env.GITHUB_TOKEN = "env-should-lose";
    expect(resolveGithubToken("ghp_explicit")).toBe("ghp_explicit");
  });

  it("reads GITHUB_TOKEN from env (not TRACKER_API_TOKEN)", () => {
    process.env.TRACKER_API_TOKEN = "legacy-tracker-token";
    process.env.GITHUB_TOKEN = "ghp_from_env";
    expect(resolveGithubToken()).toBe("ghp_from_env");
  });
});
