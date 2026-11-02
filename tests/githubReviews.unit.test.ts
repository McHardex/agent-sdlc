import { describe, expect, it } from "vitest";
import { isIgnorableReviewComment } from "../src/githubReviews.ts";

describe("isIgnorableReviewComment", () => {
  it("ignores generic bots, Bugbot, and our own PR notices", () => {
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
        user: "cursor[bot]",
        body: "### Missing auth\n**High Severity**",
      }),
    ).toBe(true);
    expect(
      isIgnorableReviewComment({
        user: "cursor",
        body: "<!-- BUGBOT_REVIEW -->\nCursor Bugbot has reviewed your changes",
      }),
    ).toBe(true);
    expect(
      isIgnorableReviewComment({
        user: "someone",
        body: "Opened a PR for review:\nhttps://example.com",
      }),
    ).toBe(true);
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
