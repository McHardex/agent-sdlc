import { describe, expect, it } from "vitest";
import {
  formatLocalJobMemory,
  localResumeJudgment,
  looksLikeBareAck,
  unambiguousNeedsYouTicket,
  looksLikeBudgetOverride,
  looksLikeFactoryStartIntent,
  looksLikeNeedsYouAnswer,
  looksLikeQuestion,
  looksLikeResumePausedJob,
  looksLikeSyncPrRequest,
  pickNeedsYouTicketForAnswer,
  pickNextPausedBudgetTicket,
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
    expect(
      looksLikeNeedsYouAnswer(
        "Ok but why did this run 2 cloud agents",
      ),
    ).toBe(false);
    expect(
      looksLikeNeedsYouAnswer(
        "This should not happen though… but retry",
      ),
    ).toBe(false);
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
    expect(
      looksLikeSyncPrRequest(
        "https://github.com/McHardex/luckZone/pull/5",
      ),
    ).toBe(true);
    expect(
      looksLikeSyncPrRequest("Issue 2 is already merged, mark task done"),
    ).toBe(true);
  });
});

describe("budget override and resume paused", () => {
  it("detects override / start anyway phrasing", () => {
    expect(looksLikeBudgetOverride("I can overidde so start it anyway")).toBe(
      true,
    );
    expect(looksLikeBudgetOverride("No need to queue it. Start it jow")).toBe(
      true,
    );
    expect(looksLikeResumePausedJob("Resume the paused job")).toBe(true);
  });

  it("picks the latest paused_budget ticket", () => {
    const jobs = [
      {
        eventId: "a",
        status: "pr_closed" as const,
        detail: "x",
        createdAt: "2026-11-09T20:00:00Z",
        ticketId: "McHardex/luckZone#2",
      },
      {
        eventId: "b",
        status: "paused_budget" as const,
        detail: "spent",
        createdAt: "2026-11-09T21:50:00Z",
        ticketId: "McHardex/luckZone#3",
      },
    ];
    expect(pickNextPausedBudgetTicket(jobs)).toBe("McHardex/luckZone#3");
  });
});

describe("looksLikeFactoryStartIntent", () => {
  it("catches restart factory from chat", () => {
    expect(
      looksLikeFactoryStartIntent(
        "I have restarted so let's resume the paused ticket and run intake",
      ),
    ).toBe(true);
    expect(looksLikeFactoryStartIntent("Merged. Start the next task in pipeline")).toBe(
      true,
    );
  });
});

describe("local resume from memory", () => {
  const grill = (id: string) => ({
    ticketId: id,
    detail: "## Grill round 1\nQ1",
  });

  it("answers yes locally when only one product wait is open", () => {
    const open = [
      { ticketId: "McHardex/apod#19", detail: "## Setup blocked\nbilling" },
      grill("McHardex/luckZone#3"),
    ];
    expect(unambiguousNeedsYouTicket(open, "yes")).toBe("McHardex/luckZone#3");
    expect(localResumeJudgment({ text: "yes", open })?.reason).toBe("local:memory");
  });

  it("does not guess when two grills are open and nothing names one", () => {
    const open = [grill("McHardex/luckZone#2"), grill("McHardex/luckZone#3")];
    expect(unambiguousNeedsYouTicket(open, "retry")).toBeUndefined();
    expect(localResumeJudgment({ text: "retry", open })).toBeNull();
    expect(
      unambiguousNeedsYouTicket(open, "retry", "McHardex/luckZone#3"),
    ).toBe("McHardex/luckZone#3");
  });

  it("includes the waiting decision in local memory text", () => {
    const text = formatLocalJobMemory(
      [
        {
          eventId: "1",
          status: "needs_you",
          detail: "## Decision\nUse local storage?",
          createdAt: "t",
          ticketId: "McHardex/luckZone#3",
          summary: "Remember the best time",
        },
      ],
      [grill("McHardex/luckZone#3")],
    );
    expect(text).toContain("luckZone#3");
    expect(text).toContain("Remember the best time");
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
