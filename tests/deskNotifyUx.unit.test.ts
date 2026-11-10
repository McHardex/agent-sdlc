import { describe, expect, it } from "vitest";
import {
  ensureDeskReplyStructure,
  formatBriefReplyHtml,
} from "../src/briefFollowUpCompose.ts";
import { steerInsteadOfPickup } from "../src/managerDesk.ts";
import { coderResultLine } from "../src/processHumanReply/deskMutate.ts";
import { wholeSentences } from "../src/humanBrief.ts";
import {
  extractLatestGrillBody,
  proseAfterMark,
  GRILL_MARK,
} from "../src/needsYouAsk.ts";
import { buildNeedsYouNotify } from "../src/operatorNotify.ts";
import { formatGrillRoundAsk } from "../src/mattGrilling.ts";

describe("grill mark parsing", () => {
  it("proseAfterMark skips instructional lines and keeps the question", () => {
    const ask = formatGrillRoundAsk({
      round: 2,
      roundMarkdown:
        "❓ **Q1** - **Ship Redis?**\n\nShould we add Redis for cache?\n\n➡️ Yes — add Redis.",
      ticketPreview: "Add caching",
    });
    const prose = proseAfterMark(ask, GRILL_MARK);
    expect(prose).toMatch(/Ship Redis|add Redis|cache/i);
    expect(prose).not.toMatch(/^Answer each question/i);
    expect(prose).not.toMatch(/^round 2$/i);
  });

  it("extractLatestGrillBody prefers the last round", () => {
    const detail = [
      "## Grill round 1",
      "❓ **Q1** - Round one only?",
      "",
      formatGrillRoundAsk({
        round: 3,
        roundMarkdown: "❓ **Q1** - Round three question?\n\n➡️ Yes.",
        ticketPreview: "Ticket",
      }),
    ].join("\n");
    const { round, body } = extractLatestGrillBody(detail);
    expect(round).toBe(3);
    expect(body).toMatch(/Round three/i);
    expect(body).not.toMatch(/Round one/i);
  });
});

describe("desk chat reply structure", () => {
  it("keeps short unlabeled walls as natural chat", () => {
    const wall =
      "apod#19 is abandoned in this snapshot — no PR on file. Say retry #19 when you want it run again.";
    const structured = ensureDeskReplyStructure(wall);
    expect(structured).toBe(wall);
    expect(structured).not.toMatch(/^Do\n/);
    const html = formatBriefReplyHtml(wall);
    expect(html).not.toMatch(/<b>Status<\/b>/);
    expect(html).toMatch(/apod#19/);
  });

  it("collapses Answer/Status/Next into natural prose (drops Status)", () => {
    const html = formatBriefReplyHtml(
      [
        "Answer",
        "Billing was empty; agent pushed a branch but no PR opened.",
        "Status",
        "needs_you — billing",
        "Next",
        "Top up, then tap Retry now.",
      ].join("\n"),
    );
    expect(html).toMatch(/Retry/i);
    expect(html).toMatch(/Billing/i);
    expect(html).not.toMatch(/<b>Status<\/b>/);
    expect(html).not.toMatch(/<b>Next<\/b>/);
    expect(html).not.toMatch(/<b>Answer<\/b>/);
  });

  it("keeps a bare link as a link", () => {
    const html = formatBriefReplyHtml(
      "• https://github.com/McHardex/agent-sdlc/pull/114",
    );
    expect(html).toContain("PR #114");
    expect(html).not.toContain("<b>Https://");
  });
});

describe("needs_you that already has a coder", () => {
  it("steers instead of starting another run", () => {
    expect(
      steerInsteadOfPickup({
        eventId: "1",
        status: "needs_you",
        detail: "Review needs input: investigate the root cause",
        createdAt: "2026-11-10T16:30:00.000Z",
        ticketId: "McHardex/agent-sdlc#112",
        agentId: "bc-1",
        branch: "cursor/issue-112",
      }),
    ).toBe(true);
    expect(
      steerInsteadOfPickup({
        eventId: "2",
        status: "needs_you",
        detail: "## Setup blocked\nKind: billing",
        createdAt: "2026-11-10T16:30:00.000Z",
        ticketId: "GH-19",
        repoUrl: "https://github.com/a/b.git",
      }),
    ).toBe(false);
  });
});

describe("grill notify UX regression", () => {
  it("renders Q cards from formatGrillRoundAsk output", () => {
    const ask = formatGrillRoundAsk({
      round: 2,
      roundMarkdown: [
        "❓ **Q1** - **What counts as a design issue?**",
        "Should we treat design issues as structural problems?",
        "",
        "➡️ Yes — maintainer-focused definition.",
      ].join("\n"),
      ticketPreview: "Scan UI",
    });
    const ping = buildNeedsYouNotify({
      ticketId: "McHardex/rickandmorty#4",
      ask,
    });
    expect(ping.body).toMatch(/Grill · round 2/);
    expect(ping.body).toMatch(/design issue/i);
    expect(ping.body).toMatch(/<b>Rec<\/b>|Rec/);
    expect(ping.body).not.toMatch(/Need your call on:/i);
    expect(ping.body).not.toMatch(/\*\*/);
  });

  it("handles **Q1 - Title**: body markdown without leftover stars or mid-cut titles", () => {
    const ask = formatGrillRoundAsk({
      round: 4,
      roundMarkdown: [
        "**Grill round 4** — reply in Telegram: 1 yes, 2 yes, … or note exceptions.",
        "",
        "**Q1 - Lock the decision baseline**: Treat the round 3 table (D1–D10) as the full agreed scope for issue #4, with no silent changes unless you call them out.",
        "",
        "➡️ Yes — D1–D10 stand as written.",
        "",
        "**Q2 - Authorize the scan**: After you answer this round, should the agent run the design scan?",
        "",
        "➡️ Yes — execute the scan; no code fixes.",
        "",
        "**Q3 - Out of band**: Should job-status updates stay outside issue #4?",
        "",
        "➡️ Yes — factory ops only.",
        "",
        "**Q4 - Format**: Keep Telegram short?",
        "",
        "➡️ Yes.",
      ].join("\n"),
      ticketPreview: "Scan UI",
    });
    const ping = buildNeedsYouNotify({
      ticketId: "McHardex/rickandmorty#4",
      ask,
    });
    expect(ping.body).toMatch(/Grill · round 4/);
    expect(ping.body).toMatch(/Q1 — Lock the decision baseline/);
    expect(ping.body).not.toMatch(/\*\*/);
    expect(ping.body).toMatch(/\+1 more|Reply: 1 yes/);
    // Title stays short — full ask lives in the quote, not the bold line.
    expect(ping.body).not.toMatch(/<b>Q1 — Lock the decision baseline: Treat/);
  });
});

describe("notifier prose", () => {
  it("keeps a decision through the question mark", () => {
    const ask =
      "Each ticket can be capped, but does this also solve the root problem? A cloud agent on an active ticket becomes unusable and another one gets started.";
    const shown = wholeSentences(ask, 80);
    expect(shown).toBe(
      "Each ticket can be capped, but does this also solve the root problem?",
    );
    expect(shown).not.toContain("…");
  });
});

describe("coder result line", () => {
  it("names the pull request and does not echo the instruction", () => {
    const line = coderResultLine({
      prUrl: "https://github.com/McHardex/agent-sdlc/pull/114",
    });
    expect(line).toMatch(/Done\. The coder finished and updated PR #114/);
    expect(line).toContain("https://github.com/McHardex/agent-sdlc/pull/114");
    expect(line).not.toMatch(/Follow my comment|root cause/i);
  });
});
