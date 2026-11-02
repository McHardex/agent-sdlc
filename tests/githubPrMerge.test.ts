import { describe, expect, it } from "vitest";
import {
  getPullRequestMergeState,
  waitForPullRequestMergeState,
} from "../src/githubPrMerge.ts";
import { reconcilePullRequests } from "../src/reconcilePrs.ts";
import { memoryStub, scriptedJev } from "./helpers.ts";

describe("getPullRequestMergeState", () => {
  it("skips hermetic example.com PRs without needing GitHub auth", async () => {
    await expect(
      getPullRequestMergeState({
        prUrl: "https://github.com/example/test/pull/1",
      }),
    ).resolves.toBeNull();
  });

  it("throws when GitHub auth is unavailable (null would look like a gone PR)", async () => {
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
      ).rejects.toThrow(/No GitHub auth/i);
    } finally {
      process.env.PATH = prevPath;
      if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = prevToken;
    }
  });

  it("waitFor soft-skips auth errors so a just-opened PR is not failed", async () => {
    const prevPath = process.env.PATH;
    const prevToken = process.env.GITHUB_TOKEN;
    process.env.PATH = "/nonexistent";
    delete process.env.GITHUB_TOKEN;
    try {
      await expect(
        waitForPullRequestMergeState({
          prUrl: "https://github.com/acme/app/pull/1",
          attempts: 1,
          fetchImpl: async () => {
            throw new Error("fetch should not run");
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

describe("reconcilePullRequests + auth miss", () => {
  it("does not write pr_closed when merge probe throws (auth miss)", async () => {
    const memory = memoryStub();
    await memory.saveJob({
      eventId: "1",
      status: "pr_opened",
      detail: "https://github.com/acme/app/pull/9",
      createdAt: "2026-01-01T00:00:00.000Z",
      ticketId: "GH-9",
      repoUrl: "https://github.com/acme/app.git",
    });

    const result = await reconcilePullRequests({
      memory,
      jev: scriptedJev(),
      getMergeState: async () => {
        throw new Error("No GitHub auth: run `gh auth login` or set GITHUB_TOKEN");
      },
    });

    expect(result.closed).toHaveLength(0);
    expect(memory.rows.every((j) => j.status !== "pr_closed")).toBe(true);
    expect(memory.rows.at(-1)?.status).toBe("pr_opened");
  });
});
