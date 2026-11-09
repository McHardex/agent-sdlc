import { describe, expect, it } from "vitest";
import {
  looksLikeBareAck,
  looksLikeNeedsYouAnswer,
  looksLikeQuestion,
  looksLikeSyncPrRequest,
  pickNeedsYouTicketForAnswer,
} from "../src/notifierChatHeuristics.ts";
import { buildNeedsYouNotify } from "../src/operatorNotify.ts";
import { formatGrillRoundAsk } from "../src/mattGrilling.ts";

describe("looksLikeNeedsYouAnswer", () => {
  it("accepts short yes / numbered yes / topped up", () => {
    expect(looksLikeNeedsYouAnswer("yes")).toBe(true);
    expect(looksLikeNeedsYouAnswer("Yes to all")).toBe(true);
    expect(looksLikeNeedsYouAnswer("1 yes, 2 yes")).toBe(true);
    expect(looksLikeNeedsYouAnswer("topped up")).toBe(true);
    expect(looksLikeNeedsYouAnswer("retry")).toBe(true);
  });

  it("rejects questions and long prose", () => {
    expect(looksLikeNeedsYouAnswer("What’s the question?")).toBe(false);
    expect(looksLikeNeedsYouAnswer("why is there no PR?")).toBe(false);
  });
});

describe("chat misroutes from today", () => {
  it("treats thumbs-up as ack, questions as questions", () => {
    expect(looksLikeBareAck("Ok 👍")).toBe(true);
    expect(looksLikeBareAck("ok")).toBe(true);
    expect(looksLikeQuestion("What does it need?")).toBe(true);
    expect(looksLikeQuestion("Update about work on /apod repo ?")).toBe(true);
    expect(looksLikeQuestion("topped up you can restart")).toBe(false);
  });
});

describe("looksLikeSyncPrRequest", () => {
  it("catches retrieve / already exists / update cos PR", () => {
    expect(
      looksLikeSyncPrRequest("There’s already a pr for it.. why is it not in review?"),
    ).toBe(true);
    expect(looksLikeSyncPrRequest("Update cos a pr exists")).toBe(true);
    expect(
      looksLikeSyncPrRequest("It’s the only open or in the repo… so retrieve it yourself"),
    ).toBe(true);
  });
});

describe("pickNeedsYouTicketForAnswer", () => {
  it("prefers Grill over Setup blocked", () => {
    const open = [
      {
        eventId: "a",
        status: "needs_you" as const,
        detail: "## Setup blocked\nKind: billing",
        createdAt: "t",
        ticketId: "McHardex/apod#19",
      },
      {
        eventId: "b",
        status: "needs_you" as const,
        detail: "## Grill round 2\nQ1",
        createdAt: "t",
        ticketId: "McHardex/rickandmorty#4",
      },
    ];
    expect(pickNeedsYouTicketForAnswer(open, "McHardex/apod#19")).toBe(
      "McHardex/rickandmorty#4",
    );
  });
});

describe("grill choices", () => {
  it("offers Yes to all recommended", () => {
    const ask = formatGrillRoundAsk({
      round: 1,
      roundMarkdown: "❓ **Q1** - Ship?\n\n➡️ Yes.",
      ticketPreview: "x",
    });
    const ping = buildNeedsYouNotify({ ticketId: "o/r#1", ask });
    expect(ping.choices?.some((c) => /yes to all/i.test(c.label))).toBe(true);
  });
});
