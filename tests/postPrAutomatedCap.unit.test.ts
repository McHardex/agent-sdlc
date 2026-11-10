import { describe, expect, it } from "vitest";
import {
  countPostPrAutomatedFollowUps,
  isGitHubPrUrl,
  isPostPrAutomatedCapExceeded,
  isPostPrOverride,
  isPrCleanup,
  POST_PR_AUTO_EVENT_PREFIX,
  postPrCoderFollowUp,
  waivePostPrLimit,
} from "../src/postPrAutomatedCap.ts";
import { MAX_POST_PR_AUTOMATED_FOLLOW_UPS } from "../src/postPrAutomatedCap.ts";
import { fakeCoder, memoryStub } from "./helpers.ts";

const PR = "https://github.com/o/r/pull/9";

describe("postPrAutomatedCap", () => {
  it("accepts several ways to lift the limit, and spots a PR cleanup", () => {
    expect(isPostPrOverride("please lift the follow-up limit")).toBe(true);
    expect(isPostPrOverride("ignore the cap and keep going")).toBe(true);
    expect(isPostPrOverride("waive the daily budget")).toBe(false);
    expect(isPostPrOverride("fix the root cause")).toBe(false);
    expect(
      isPrCleanup("Clean up the open pull request. Drop the unrelated commits."),
    ).toBe(true);
    expect(isPrCleanup("fix the root cause on this ticket")).toBe(false);
  });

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

  it("lets an operator override run one more follow-up", async () => {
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
        return { pushed: true as const, prUrl: PR };
      },
    };
    const result = await postPrCoderFollowUp({
      memory,
      coder,
      source: "test",
      eventTag: "override",
      waiveCap: true,
      followUp: {
        repoUrl: "https://github.com/o/r.git",
        branch: "feat/x",
        comment: "override",
        prUrl: PR,
      },
    });
    expect(result.ok).toBe(true);
    expect(calls).toBe(1);
  });

  it("honors a manager lift of the post-PR limit", async () => {
    const memory = memoryStub();
    for (let i = 0; i < MAX_POST_PR_AUTOMATED_FOLLOW_UPS; i++) {
      await memory.saveJob({
        eventId: `${POST_PR_AUTO_EVENT_PREFIX}seed-${i}`,
        status: "ignored_duplicate",
        detail: PR,
        createdAt: `2026-01-01T00:00:0${i}.000Z`,
      });
    }
    await waivePostPrLimit(memory, PR, "2099-01-01T00:00:00.000Z");
    let calls = 0;
    const coder = {
      ...fakeCoder(),
      async followUp() {
        calls += 1;
        return { pushed: true as const, prUrl: PR };
      },
    };
    const result = await postPrCoderFollowUp({
      memory,
      coder,
      source: "test",
      eventTag: "after-lift",
      followUp: {
        repoUrl: "https://github.com/o/r.git",
        branch: "feat/x",
        comment: "fix the review on this PR",
        prUrl: PR,
      },
    });
    expect(result.ok).toBe(true);
    expect(calls).toBe(1);
  });
});
