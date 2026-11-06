import { describe, expect, it } from "vitest";
import {
  GITHUB_API_VERSION,
  GITHUB_STACKS_API_VERSION,
  githubApiHeaders,
} from "../src/githubApi.ts";

describe("githubApiHeaders", () => {
  it("includes unified auth and API version", () => {
    expect(githubApiHeaders("tok")).toEqual({
      Authorization: "Bearer tok",
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": GITHUB_API_VERSION,
    });
    expect(githubApiHeaders("tok", GITHUB_STACKS_API_VERSION)[
      "X-GitHub-Api-Version"
    ]).toBe(GITHUB_STACKS_API_VERSION);
  });
});
