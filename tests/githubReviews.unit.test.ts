import { describe, expect, it } from "vitest";
import {
  isBotCommenter,
  isIgnorableReviewComment,
} from "../src/githubReviews.ts";

describe("isIgnorableReviewComment", () => {
  it("ignores factory notices and dependency bots", () => {
    expect(
      isIgnorableReviewComment({
        user: "dependabot[bot]",
        body: "bump lodash",
      }),
    ).toBe(true);
    expect(
      isIgnorableReviewComment({
        user: "github-actions",
        body: "CI note",
      }),
    ).toBe(true);
    expect(
      isIgnorableReviewComment({
        user: "someone",
        body: "Opened a PR for review:\nhttps://example.com",
      }),
    ).toBe(true);
  });

  it("keeps Bugbot / cursor review findings for Judge", () => {
    expect(
      isIgnorableReviewComment({
        user: "cursor[bot]",
        body: "### Missing auth\n**High Severity**",
      }),
    ).toBe(false);
    expect(
      isIgnorableReviewComment({
        user: "cursor",
        body: "<!-- BUGBOT_REVIEW -->\nCursor Bugbot has reviewed your changes",
      }),
    ).toBe(false);
  });

  it("keeps real human comments", () => {
    expect(
      isIgnorableReviewComment({
        user: "mchardex",
        body: "please rename this helper",
      }),
    ).toBe(false);
  });
});

describe("isBotCommenter", () => {
  it("detects bots and Bugbot logins", () => {
    expect(isBotCommenter("dependabot[bot]")).toBe(true);
    expect(isBotCommenter("cursor")).toBe(true);
    expect(isBotCommenter("cursor[bot]")).toBe(true);
    expect(isBotCommenter("mchardex")).toBe(false);
  });
});
