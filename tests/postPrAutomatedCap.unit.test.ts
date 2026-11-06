import { describe, expect, it } from "vitest";
import {
  countPostPrAutomatedFollowUps,
  isGitHubPrUrl,
  isPostPrAutomatedCapExceeded,
  POST_PR_AUTO_EVENT_PREFIX,
  postPrCoderFollowUp,
} from "../src/postPrAutomatedCap.ts";
import { MAX_POST_PR_AUTOMATED_FOLLOW_UPS } from "../src/postPrAutomatedCap.ts";
import { fakeCoder, memoryStub } from "./helpers.ts";

const PR = "https://github.com/o/r/pull/9";

describe("postPrAutomatedCap", () => {
  it("detects GitHub PR URLs", () => {
    expect(isGitHubPrUrl(PR)).toBe(true);
    expect(isGitHubPrUrl("https://example.com/x")).toBe(false);
    expect(isGitHubPrUrl("implement the feature")).toBe(false);
  });

  it("counts cap rows per PR", async () => {
    const memory = memoryStub();
    for (let i = 0; i < MAX_POST_PR_AUTOMATED_FOLLOW_UPS; i++) {
      await memory.saveJob({
        eventId: `${POST_PR_AUTO_EVENT_PREFIX}test-${i}`,
        status: "ignored_duplicate",
        detail: PR,
        createdAt: `2026-01-01T00:00:0${i}.000Z`,
      });
    }
    const jobs = await memory.listJobs();
    expect(countPostPrAutomatedFollowUps(jobs, PR)).toBe(
      MAX_POST_PR_AUTOMATED_FOLLOW_UPS,
    );
    expect(isPostPrAutomatedCapExceeded(jobs, PR)).toBe(true);
  });

  it("does not cap pre-review followUp without prUrl", async () => {
    const memory = memoryStub();
    let calls = 0;
    const coder = {
      ...fakeCoder(),
      async followUp() {
        calls += 1;
        return { pushed: true as const };
      },
    };
    const result = await postPrCoderFollowUp({
      memory,
      coder,
      source: "test",
      eventTag: "pre",
      followUp: {
        repoUrl: "https://github.com/o/r.git",
        branch: "feat/x",
        comment: "keep going",
      },
    });
    expect(result.ok).toBe(true);
    expect(calls).toBe(1);
    expect(await memory.listJobs()).toHaveLength(0);
  });

  it("blocks post-PR followUp when cap is exhausted", async () => {
    const memory = memoryStub();
    for (let i = 0; i < MAX_POST_PR_AUTOMATED_FOLLOW_UPS; i++) {
      await memory.saveJob({
        eventId: `${POST_PR_AUTO_EVENT_PREFIX}seed-${i}`,
        status: "ignored_duplicate",
        detail: PR,
        createdAt: `2026-01-01T00:00:0${i}.000Z`,
      });
    }
    let calls = 0;
    const coder = {
      ...fakeCoder(),
      async followUp() {
        calls += 1;
        return { pushed: true as const };
      },
    };
    const result = await postPrCoderFollowUp({
      memory,
      coder,
      source: "test",
      eventTag: "blocked",
      followUp: {
        repoUrl: "https://github.com/o/r.git",
        branch: "feat/x",
        comment: "fix review",
        prUrl: PR,
      },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("cap_exceeded");
    }
    expect(calls).toBe(0);
  });
});
