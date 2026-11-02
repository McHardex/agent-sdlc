import { describe, expect, it } from "vitest";
import {
  actionableCard,
  completeTaskSummary,
  formatStartHere,
  formatUsdAmount,
  looksIncomplete,
  priorityWord,
  shortSummary,
  sortByPriority,
  spacedCards,
  splitSentences,
  ticketIssueUrl,
} from "../src/humanBrief.ts";
import type { JobRecord } from "../src/ports.ts";
import { htmlToPlain } from "../src/telegramFormat.ts";

describe("shortSummary", () => {
  it("prefers a substantive body line over structural headings", () => {
    expect(
      shortSummary("# Wire Telegram digest\n\nBody here"),
    ).toBe("Body here");
    expect(shortSummary("# Wire Telegram digest")).toBe("Wire Telegram digest");
  });

  it("skips grill markers", () => {
    expect(
      shortSummary("## Grill\nShould the CTA be blue?\n## Human answer\nok"),
    ).toBe("Should the CTA be blue?");
  });
});

describe("completeTaskSummary", () => {
  it("returns full sentences without ellipsis", () => {
    const blurb = completeTaskSummary(
      [
        "<!-- CURSOR_AGENT_PR_BODY_BEGIN -->",
        "Fixes #38",
        "",
        "Adds one sentence to HOW_TO_RUN so operators check the status page first.",
        "Also soft-fails merge checks when GitHub auth is missing.",
        "Keeps the change small and reversible.",
        "",
        "## Agent verification",
        "- [x] done",
        "<!-- CURSOR_AGENT_PR_BODY_END -->",
      ].join("\n"),
    );
    expect(blurb).toMatch(/status page/i);
    expect(blurb).toMatch(/soft-fails merge checks/i);
    expect(blurb).not.toContain("…");
    expect(blurb).not.toMatch(/Fixes #38/);
    expect(blurb.endsWith(".")).toBe(true);
  });

  it("stops on sentence boundaries instead of cutting mid-thought", () => {
    const long =
      "First sentence is short. Second sentence explains the product change for operators in clear language. Third sentence adds verification notes that we may keep. Fourth would be extra.";
    const blurb = completeTaskSummary(long, {
      maxSentences: 2,
      maxChars: 200,
    });
    expect(blurb).not.toContain("…");
    expect(blurb).toContain("First sentence is short.");
    expect(blurb).toContain("Second sentence explains");
    expect(blurb).not.toContain("Third sentence");
  });

  it("finishes an incomplete opener using Changes bullets", () => {
    const blurb = completeTaskSummary(
      [
        "When Jev asks plan-vs-implement and the human answers Implement, the control plane used to drop the original ticket because the question still matched `how should we`.",
        "",
        "### Changes",
        "- `src/coderMode.ts` — mode ask keeps the full ticket under Ticket",
        "- `runJob` — after a human answer never bounce needs_you for mode again",
        "- Telegram choices — Implement / Plan first / Skip for mode asks",
        "",
        "### Follow-up",
        "- more notes",
      ].join("\n"),
    );
    expect(looksIncomplete("matched how should we.")).toBe(true);
    expect(blurb).not.toMatch(/how should we\.?\s*$/i);
    expect(blurb).toMatch(/full ticket|never bounce|Implement/i);
    expect(blurb.endsWith(".")).toBe(true);
  });
});

describe("ticketIssueUrl", () => {
  it("builds a GitHub issue link from GH-N + repo", () => {
    expect(
      ticketIssueUrl("GH-30", "https://github.com/McHardex/agent-sdlc.git"),
    ).toBe("https://github.com/McHardex/agent-sdlc/issues/30");
  });
});

describe("splitSentences", () => {
  it("keeps terminators", () => {
    expect(splitSentences("One. Two! Three?")).toEqual([
      "One.",
      "Two!",
      "Three?",
    ]);
  });

  it("does not split file extensions or domains", () => {
    expect(
      splitSentences(
        "Align docs/HOW_TO_RUN.md with USAGE.md. Also check example.com/status.",
      ),
    ).toEqual([
      "Align docs/HOW_TO_RUN.md with USAGE.md.",
      "Also check example.com/status.",
    ]);
  });
});

describe("priorityWord", () => {
  it("maps P0/P1/P2 to High/Medium/Low", () => {
    expect(priorityWord("P0")).toBe("High");
    expect(priorityWord("P1")).toBe("Medium");
    expect(priorityWord("P2")).toBe("Low");
    expect(priorityWord(undefined)).toBe("Medium");
  });
});

describe("actionableCard hierarchy", () => {
  it("makes the title bold and the summary a quieter blockquote", () => {
    const card = actionableCard({
      ticket: "GH-38",
      rank: 1,
      summary: "Wire Telegram inbox",
      blurb:
        "Adds digest formatting so humans can skim PRs before opening them. Spend is broken out by vendor.",
      priority: "P0",
      links: [
        {
          label: "GH-38",
          url: "https://github.com/McHardex/agent-sdlc/issues/38",
        },
        {
          label: "PR #39",
          url: "https://github.com/McHardex/agent-sdlc/pull/39",
        },
      ],
    });
    expect(card).toContain("<b>1</b>");
    expect(card).toContain("<b>Wire Telegram inbox</b>");
    expect(card).toContain("<blockquote>");
    expect(card).toContain("issues/38");
    expect(card).toContain("pull/39");
    expect(card).not.toContain("…");
    const plain = htmlToPlain(card);
    expect(plain).toContain("High");
    expect(plain).toContain("GH-38");
  });

  it("leaves a blank line between cards", () => {
    const block = spacedCards(
      actionableCard({ ticket: "GH-1", summary: "One", priority: "P0" }),
      actionableCard({ ticket: "GH-2", summary: "Two", priority: "P1" }),
    );
    expect(block).toContain("\n\n");
  });
});

describe("formatStartHere", () => {
  it("labels the recommended action clearly", () => {
    const plain = htmlToPlain(
      formatStartHere({
        action: "Review GH-23 first — top of the review list.",
        detail: "Checkout CTA docs for brand alignment.",
      }),
    );
    expect(plain).toContain("Start here (do this first)");
    expect(plain).toContain("Review GH-23 first");
    expect(plain).toContain("Checkout CTA docs");
  });
});

describe("formatUsdAmount", () => {
  it("shows tiny Jev spend without rounding to zero", () => {
    expect(formatUsdAmount(0.000028)).toBe("$0.000028");
    expect(formatUsdAmount(6.23)).toBe("$6.23");
    expect(formatUsdAmount(0)).toBe("$0");
  });
});

describe("sortByPriority", () => {
  it("puts P0 before P2", () => {
    const jobs: JobRecord[] = [
      {
        eventId: "a",
        ticketId: "GH-2",
        status: "pr_opened",
        detail: "https://github.com/a/b/pull/2",
        createdAt: "2026-01-01T00:00:00.000Z",
        priority: "P2",
      },
      {
        eventId: "b",
        ticketId: "GH-1",
        status: "pr_opened",
        detail: "https://github.com/a/b/pull/1",
        createdAt: "2026-01-01T01:00:00.000Z",
        priority: "P0",
      },
    ];
    expect(sortByPriority(jobs).map((j) => j.ticketId)).toEqual([
      "GH-1",
      "GH-2",
    ]);
  });
});
