import { describe, expect, it } from "vitest";
import {
  buildTicketInquiry,
  deskCandidateTicketIds,
  formatInquiryFallback,
  formatTicketInquiryFacts,
  inquiryFactsAreThin,
} from "../src/ticketInquiry.ts";
import type { JobRecord } from "../src/ports.ts";
import { ticketPickChoices, thinInquiryChoices } from "../src/needsYouChoices.ts";
import {
  decodeChoiceCallback,
  encodeChoiceCallback,
} from "../src/telegramNotifier.ts";
import { normalizeBriefChatAction } from "../src/briefChatUnderstand.ts";

describe("normalizeBriefChatAction", () => {
  it("maps legacy actions onto the desk vocabulary", () => {
    expect(normalizeBriefChatAction("continue_pr")).toBe("coding_instruction");
    expect(normalizeBriefChatAction("reply")).toBe("ticket_question");
    expect(normalizeBriefChatAction("overview_status")).toBe("overview_status");
    expect(normalizeBriefChatAction("pickup_ticket")).toBe("pickup_ticket");
    expect(normalizeBriefChatAction("prioritize_ticket")).toBe("prioritize_ticket");
    expect(normalizeBriefChatAction("close_pr")).toBe("close_pr");
    expect(normalizeBriefChatAction("comment_pr")).toBe("comment_pr");
    expect(normalizeBriefChatAction("run_intake")).toBe("run_intake");
    expect(normalizeBriefChatAction("unarchive_ticket")).toBe("unarchive_ticket");
    expect(normalizeBriefChatAction("orient_ticket")).toBe("orient_ticket");
  });
});

describe("ticketInquiry", () => {
  const now = new Date().toISOString();
  const jobs: JobRecord[] = [
    {
      eventId: "1",
      status: "running",
      detail: "Build CTA",
      createdAt: now,
      ticketId: "GH-70",
      agentId: "bc-70",
      summary: "Checkout CTA",
      blurb: "Shared button",
    },
    {
      eventId: "2",
      status: "pr_opened",
      detail: "https://github.com/a/b/pull/40",
      createdAt: now,
      ticketId: "GH-30",
      branch: "cursor/gh-30",
      repoUrl: "https://github.com/a/b.git",
      summary: "Spend display",
    },
  ];

  it("lists desk candidates with running before review PRs", () => {
    expect(deskCandidateTicketIds(jobs)).toEqual(["GH-70", "GH-30"]);
  });

  it("builds read-only facts with PR state and review summary", async () => {
    const facts = await buildTicketInquiry({
      ticketId: "GH-30",
      jobs,
      fetchPr: async () => ({
        title: "Wire spend",
        body: "Shows spend in digest.",
        files: ["src/brief.ts"],
        diffExcerpt: "",
        state: "open",
        merged: false,
      }),
      listReviews: async () => [
        {
          id: 1,
          body: "Looks good",
          user: "alice",
          createdAt: "2026-01-02T00:00:00.000Z",
          kind: "pr-review" as const,
        },
      ],
    });
    expect(facts.prTitle).toBe("Wire spend");
    expect(facts.prState).toMatch(/open/);
    expect(facts.reviewSummary).toMatch(/alice/);
    expect(facts.prUrl).toContain("/pull/40");
    expect(formatTicketInquiryFacts(facts)).toMatch(/Spend display/);
    expect(inquiryFactsAreThin(facts)).toBe(false);
    expect(
      formatInquiryFallback({ question: "What changed?", facts }),
    ).toMatch(/GH-30/);
  });

  it("flags thin facts and offers desk choices", () => {
    expect(
      inquiryFactsAreThin({ ticketId: "GH-1", status: "running" }),
    ).toBe(true);
    const choices = thinInquiryChoices({ otherTicketIds: ["GH-2"] });
    expect(choices.some((c) => c.kind === "focus")).toBe(true);
    expect(choices.some((c) => c.kind === "type_more")).toBe(false);
  });
});

describe("ticketPickChoices + focus callbacks", () => {
  it("encodes focus choices from needsYouChoices", () => {
    const choices = ticketPickChoices(["GH-30", "GH-31"]);
    expect(choices.every((c) => c.kind === "focus")).toBe(true);
    const encoded = encodeChoiceCallback("desk", choices[0]!);
    expect(decodeChoiceCallback(encoded)).toEqual({
      kind: "focus",
      ticketId: "GH-30",
      value: "GH-30",
    });
  });
});
