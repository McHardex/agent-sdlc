import { describe, expect, it, vi } from "vitest";
import { getPullRequestMergeState } from "../src/githubPrMerge.ts";
import { hermeticGetMergeState } from "./helpers.ts";

describe("getPullRequestMergeState", () => {
  it("uses fetchImpl instead of calling the network stack", async () => {
    const fetchImpl = vi.fn(async () => ({
      status: 404,
      ok: false,
      text: async () => "not found",
    })) as unknown as typeof fetch;

    const state = await getPullRequestMergeState({
      prUrl: "https://github.com/example/test/pull/1",
      token: "hermetic-token",
      fetchImpl,
    });

    expect(state).toBeNull();
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toContain("/repos/example/test/pulls/1");
    expect((init as RequestInit).headers).toMatchObject({
      Authorization: "Bearer hermetic-token",
    });
  });
});
