import { describe, expect, it, vi } from "vitest";

vi.mock("../src/githubAuth.ts", () => ({
  tryResolveGithubToken: () => undefined,
}));

import { getPullRequestMergeState } from "../src/githubPrMerge.ts";

describe("getPullRequestMergeState", () => {
  it("returns null when GitHub auth is unavailable (hermetic CI)", async () => {
    const fetchImpl = vi.fn();
    const state = await getPullRequestMergeState({
      prUrl: "https://github.com/example/test/pull/1",
      fetchImpl,
    });
    expect(state).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
