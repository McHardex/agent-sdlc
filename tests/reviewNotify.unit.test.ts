import { describe, expect, it } from "vitest";
import {
  buildReviewActivityNotify,
  reviewCommentExcerpt,
} from "../src/operatorNotify.ts";

describe("review notifier shape", () => {
  it("strips markdown and truncates long Bugbot-style comments", () => {
    const raw = [
      "## Severity",
      "**High** — possible leak",
      "```ts",
      "const x = process.env.SECRET",
      "```",
      "Please rotate keys and fix env loading.",
    ].join("\n");
    const excerpt = reviewCommentExcerpt(raw, 200);
    expect(excerpt).not.toMatch(/```/);
    expect(excerpt).not.toMatch(/\*\*/);
    expect(excerpt.length).toBeLessThanOrEqual(220);
    expect(excerpt).toMatch(/rotate keys/i);
  });

  it("builds structured HTML, not a raw comment dump", () => {
    const ping = buildReviewActivityNotify({
      kind: "addressed",
      ticketId: "McHardex/agent-sdlc#112",
      prUrl: "https://github.com/McHardex/agent-sdlc/pull/114",
      comment: "# Findings\n\n- **Issue 1**\n\nLong ".repeat(40),
    });
    expect(ping.bodyIsHtml).toBe(true);
    expect(ping.body).toContain("Review comment");
    expect(ping.body).not.toContain("# Findings");
    expect(ping.body).not.toContain("**Issue");
    expect(ping.title).toContain("#112");
  });
});
