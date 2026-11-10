import { describe, expect, it } from "vitest";
import {
  formatSetupBlockedDetail,
  humanizeJobBlockerAsk,
  parseSetupBlockedDetail,
} from "../src/jobBlockerAsk.ts";
import {
  buildNeedsYouNotify,
  buildDeskAckNotify,
  buildPrReadyNotify,
  formatDecisionAsk,
} from "../src/operatorNotify.ts";

describe("humanizeJobBlockerAsk", () => {
  it("returns structured setup-blocked detail in vitest", async () => {
    const out = await humanizeJobBlockerAsk({
      rawError:
        'create Cloud Agent failed: 401 {"code":"error","message":"Invalid User API Key"}',
      ticketId: "owner/repo#1",
      attempts: 3,
    });
    expect(out.detail).toContain("## Setup blocked");
    expect(out.detail).toContain("What happened");
    expect(out.detail).toContain("What you should do");
    expect(parseSetupBlockedDetail(out.detail)?.whatHappened.length).toBeGreaterThan(5);
  });
});

describe("buildNeedsYouNotify shapes", () => {
  it("formats setup blocked as Blocked title with Retry, not Decision", () => {
    const detail = formatSetupBlockedDetail({
      kind: "billing",
      whatHappened: "Prepaid balance is empty.",
      whatYouDo: "Top up billing, then reply to retry.",
      ticketId: "owner/repo#9",
      attempts: 3,
    });
    const ping = buildNeedsYouNotify({
      ticketId: "owner/repo#9",
      ask: detail,
    });
    expect(ping.title).toMatch(/^Blocked ·/);
    expect(ping.body).toMatch(/What happened/i);
    expect(ping.body).toMatch(/What you should do/i);
    expect(ping.choices?.some((c) => c.label === "Retry now")).toBe(true);
    expect(ping.title).not.toMatch(/^Decision/);
  });

  it("treats unmarked instructional blockers as Blocked, not Decision", () => {
    const ping = buildNeedsYouNotify({
      ticketId: "owner/repo#19",
      ask: "Cloud Agent couldn’t start because your prepaid balance is empty. Top up billing, then reply here when you’re ready.",
    });
    expect(ping.title).toMatch(/^Blocked ·/);
    expect(ping.choices?.some((c) => c.label === "Retry now")).toBe(true);
    expect(ping.title).not.toMatch(/^Decision/);
  });

  it("formats grill as Grill title", () => {
    const ping = buildNeedsYouNotify({
      ticketId: "owner/repo#4",
      ask: [
        "## Grill round 1",
        "",
        "❓ **Q1** - What counts as a design issue?",
        "",
        "Ticket:",
        "Scan UI",
      ].join("\n"),
    });
    expect(ping.title).toMatch(/^Grill ·/);
    expect(ping.body).toMatch(/Grill · round 1|Grill/);
  });

  it("shows latest grill round + real Qs, not meta shell text", () => {
    const ping = buildNeedsYouNotify({
      ticketId: "owner/repo#4",
      ask: [
        "## Grill round 1",
        "Answer each question (yes = accept the recommended answer).",
        "❓ **Q1** - Old question from round 1?",
        "",
        "## Grill round 2",
        "Answer each question (yes = accept the recommended answer).",
        "Reply in Telegram with your answers, then we continue or start coding.",
        "",
        "❓ **Q1** - **What counts as a design issue?**",
        "Should we treat design issues as structural problems?",
        "",
        "➡️ Yes — maintainer-focused definition.",
        "",
        "Ticket:",
        "Scan UI",
      ].join("\n"),
    });
    expect(ping.body).toMatch(/Grill · round 2/);
    expect(ping.body).not.toMatch(/Need your call on:/i);
    expect(ping.body).not.toMatch(/Answer each question/i);
    expect(ping.body).toMatch(/design issue/i);
    expect(ping.body).toMatch(/Rec/);
    expect(ping.body).not.toMatch(/Old question from round 1/i);
    expect(ping.body).not.toMatch(/\*\*/);
  });

  it("formats ## Decision as Decision, not Grill", () => {
    const ask = formatDecisionAsk(
      "Which signup CTA — blue or green?",
      "Ship CTA ticket",
    );
    expect(ask).toContain("## Decision");
    expect(ask).not.toContain("## Grill");
    const ping = buildNeedsYouNotify({
      ticketId: "owner/repo#2",
      ask,
    });
    expect(ping.title).toMatch(/^Decision ·/);
    expect(ping.choices?.some((c) => /blue|green/i.test(c.label))).toBe(true);
  });

  it("formats Wayfinder as its own shape", () => {
    const ping = buildNeedsYouNotify({
      ticketId: "owner/repo#5",
      ask: [
        "## Wayfinder",
        "",
        "Should layer 1 land auth first?",
        "",
        "Ticket:",
        "Big feature",
      ].join("\n"),
    });
    expect(ping.title).toMatch(/^Wayfinder ·/);
    expect(ping.choices?.some((c) => c.label === "Continue")).toBe(true);
    expect(ping.body).toContain("Should layer 1 land auth first?");
  });
});

describe("other operator pings", () => {
  it("desk ack is structured", () => {
    const ping = buildDeskAckNotify({
      kind: "Intake",
      lead: "Nothing new to start.",
      detailLines: ["Started 0 new tickets", "Skipped owner/repo#1 — already running"],
      next: "Labeled issues are already in progress.",
    });
    expect(ping.title).toBe("Intake");
    expect(ping.body).toMatch(/What|Next|Intake|Skipped/i);
  });

  it("PR ready is structured with link", () => {
    const ping = buildPrReadyNotify({
      ticketId: "owner/repo#3",
      prUrl: "https://github.com/owner/repo/pull/3",
      summary: "CTA color wiring",
    });
    expect(ping.title).toMatch(/^PR ready ·/);
    expect(ping.body).toMatch(/PR ready|review/i);
  });
});
