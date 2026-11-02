import { describe, expect, it } from "vitest";
import {
  answerBriefQuestion,
  wantsBriefOverview,
} from "../src/briefAnswer.ts";
import { formatBriefReplyHtml } from "../src/briefFollowUpCompose.ts";
import { withIsolatedData } from "./helpers.ts";

describe("answerBriefQuestion", () => {
  it("falls back to a spaced explanation without dumping a PR wall", async () => {
    await withIsolatedData(async () => {
      const prev = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
      delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
      try {
        const body = await answerBriefQuestion({
          humanText: "Explain this ticket further",
          item: {
            ticketId: "GH-23",
            status: "pr_opened",
            section: "review",
            rank: 1,
            summary: "document checkout CTA (Buy now, brand blue)",
            blurb: "Update the checkout CTA to match the brand.",
            prUrl: "https://github.com/example/x/pull/24",
          },
        });
        expect(body).toMatch(/GH-23/);
        expect(body).toMatch(/what it is/i);
        expect(body).toMatch(/Status/);
        expect(body).toMatch(/Explain this ticket further/);
        expect(body).not.toMatch(/CURSOR_AGENT_PR_BODY/);
        // Blank lines for phone readability
        expect(body).toMatch(/\n\n/);
        const html = formatBriefReplyHtml(body);
        expect(html).toMatch(/<b>/);
        expect(html).toMatch(/PR #24|pull\/24/);
      } finally {
        if (prev === undefined) delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
        else process.env.GOOGLE_GENERATIVE_AI_API_KEY = prev;
      }
    });
  });

  it("detects overview asks vs single-ticket asks", () => {
    expect(wantsBriefOverview("explain the tickets")).toBe(true);
    expect(wantsBriefOverview("summarize the brief")).toBe(true);
    expect(wantsBriefOverview("Explain this ticket further")).toBe(false);
    expect(wantsBriefOverview("explain GH-23")).toBe(false);
  });
});
