import { describe, expect, it } from "vitest";
import { ensureDeskReplyStructure } from "../src/briefFollowUpCompose.ts";
import { pickOpenPrForIssue } from "../src/githubDeskOps.ts";
import { preferNeedsYouFocus } from "../src/processHumanReply.ts";
import { buildNeedsYouNotify } from "../src/operatorNotify.ts";
import { formatGrillRoundAsk } from "../src/mattGrilling.ts";
import { normalizeBriefChatAction } from "../src/briefChatUnderstand.ts";

describe("preferNeedsYouFocus", () => {
  it("prefers Grill over Setup blocked when focus is stale setup", () => {
    const open = [
      {
        eventId: "a",
        status: "needs_you" as const,
        detail: "## Setup blocked\nKind: billing\nWhat happened\nEmpty.",
        createdAt: "2026-01-01",
        ticketId: "McHardex/apod#19",
      },
      {
        eventId: "b",
        status: "needs_you" as const,
        detail: "## Grill round 2\n❓ Q1 - Ship it?",
        createdAt: "2026-01-02",
        ticketId: "McHardex/rickandmorty#4",
      },
    ];
    expect(preferNeedsYouFocus(open, "McHardex/apod#19")).toBe(
      "McHardex/rickandmorty#4",
    );
  });

  it("keeps single open ticket", () => {
    const open = [
      {
        eventId: "a",
        status: "needs_you" as const,
        detail: "## Grill round 1\nQ1",
        createdAt: "2026-01-01",
        ticketId: "owner/repo#1",
      },
    ];
    expect(preferNeedsYouFocus(open, "other")).toBe("owner/repo#1");
  });
});

describe("pickOpenPrForIssue", () => {
  it("matches Fixes #N then sole open PR", () => {
    const open = [
      {
        prUrl: "https://github.com/a/b/pull/9",
        number: 9,
        title: "Unrelated",
        body: "nope",
        headRef: "feat",
        htmlUrl: "https://github.com/a/b/pull/9",
      },
      {
        prUrl: "https://github.com/a/b/pull/20",
        number: 20,
        title: "fix debts",
        body: "Fixes #19\n\nDone.",
        headRef: "cursor/setup-blocked-ba3c",
        htmlUrl: "https://github.com/a/b/pull/20",
      },
    ];
    expect(pickOpenPrForIssue(open, 19)?.number).toBe(20);
    expect(pickOpenPrForIssue([open[0]!], 19)?.number).toBe(9);
  });
});

describe("chat voice structure", () => {
  it("leaves short natural replies unlabeled", () => {
    const reply =
      "Found PR #20 for apod#19 and linked it. Say if you want more coding on it.";
    expect(ensureDeskReplyStructure(reply)).toBe(reply);
    expect(ensureDeskReplyStructure(reply)).not.toMatch(/^Do\n/);
  });

  it("collapses Status walls into prose", () => {
    const out = ensureDeskReplyStructure(
      ["Answer", "Billing empty.", "Status", "needs_you", "Next", "Tap Retry."].join(
        "\n",
      ),
    );
    expect(out).toMatch(/Retry/i);
    expect(out).not.toMatch(/^Status$/m);
  });
});

describe("sync_pr action recognized", () => {
  it("keeps sync_pr", () => {
    expect(normalizeBriefChatAction("sync_pr")).toBe("sync_pr");
  });
});

describe("grill notify stays clean", () => {
  it("does not show meta shell or markdown stars", () => {
    const ask = formatGrillRoundAsk({
      round: 4,
      roundMarkdown: [
        "**Grill round 4** — reply in Telegram: 1 yes, 2 yes.",
        "",
        "**Q1 - Lock baseline**: Treat D1–D10 as agreed scope.",
        "",
        "➡️ Yes — stand as written.",
      ].join("\n"),
      ticketPreview: "Scan",
    });
    const ping = buildNeedsYouNotify({
      ticketId: "McHardex/rickandmorty#4",
      ask,
    });
    expect(ping.body).toMatch(/Grill · round 4/);
    expect(ping.body).toMatch(/Q1 — Lock baseline/);
    expect(ping.body).not.toMatch(/\*\*/);
    expect(ping.body).not.toMatch(/Need your call on:/i);
  });
});
