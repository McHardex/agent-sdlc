import { describe, expect, it } from "vitest";
import { getPullRequestMergeState } from "../src/githubPrMerge.ts";

describe("getPullRequestMergeState", () => {
  it("skips hermetic example.com PRs without needing GitHub auth", async () => {
    await expect(
      getPullRequestMergeState({
        prUrl: "https://github.com/example/test/pull/1",
      }),
    ).resolves.toBeNull();
  });

  it("returns null when GitHub auth is unavailable instead of throwing", async () => {
    const prevPath = process.env.PATH;
    const prevToken = process.env.GITHUB_TOKEN;
    process.env.PATH = "/nonexistent";
    delete process.env.GITHUB_TOKEN;
    try {
      await expect(
        getPullRequestMergeState({
          prUrl: "https://github.com/acme/app/pull/1",
          fetchImpl: async () => {
            throw new Error("fetch should not run without auth");
          },
        }),
      ).resolves.toBeNull();
    } finally {
      process.env.PATH = prevPath;
      if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = prevToken;
    }
  });
});
