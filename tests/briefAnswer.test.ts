import { describe, expect, it } from "vitest";
import { answerBriefQuestion } from "../src/briefAnswer.ts";
import { withIsolatedData } from "./helpers.ts";

describe("answerBriefQuestion", () => {
  it("falls back without inventing brand facts when LLM key is absent", async () => {
    await withIsolatedData(async () => {
      const prev = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
      delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
      try {
        const body = await answerBriefQuestion({
          humanText: "What brand?",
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
        expect(body).toMatch(/What brand/);
        expect(body.toLowerCase()).toMatch(/isn.?t specified|not specified|only have/);
      } finally {
        if (prev === undefined) delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
        else process.env.GOOGLE_GENERATIVE_AI_API_KEY = prev;
      }
    });
  });
});
