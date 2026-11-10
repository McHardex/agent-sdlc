import { describe, expect, it } from "vitest";
import {
  formatJournalHit,
  journalQueryTokens,
  journalSinceIso,
  scoreJournalEvent,
} from "../src/journalRecall.ts";
import type { JournalEvent } from "../src/journal.ts";

describe("journal recall", () => {
  const now = new Date("2026-11-09T22:00:00.000Z");

  it("opens yesterday at the previous UTC midnight", () => {
    expect(journalSinceIso("what did we do yesterday on luckZone?", now)).toBe(
      "2026-11-08T00:00:00.000Z",
    );
  });

  it("drops time words and keeps the repo token", () => {
    expect(journalQueryTokens("what did we do yesterday on luckZone?")).toEqual([
      "luckzone",
    ]);
  });

  it("scores a ticket hit above an unrelated line", () => {
    const hit: JournalEvent = {
      at: "2026-11-08T21:00:00.000Z",
      kind: "job_status",
      ticketId: "McHardex/luckZone#2",
      fields: { status: "pr_closed" },
    };
    const miss: JournalEvent = {
      at: "2026-11-08T21:00:00.000Z",
      kind: "notify_in",
      fields: { text: "hello" },
    };
    const tokens = journalQueryTokens("yesterday luckZone");
    expect(scoreJournalEvent(hit, tokens)).toBeGreaterThan(scoreJournalEvent(miss, tokens));
    expect(formatJournalHit(hit)).toContain("luckZone#2");
  });
});
