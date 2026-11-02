import { describe, expect, it } from "vitest";
import { recordPrSpend, recordTypesafeSpend } from "../src/budget.ts";
import {
  buildSpendDigestHint,
  isValidSpendDigest,
  loadSpendDigest,
  spendBreakdownToDigest,
} from "../src/spendDigest.ts";
import { withIsolatedData } from "./helpers.ts";

describe("buildSpendDigestHint", () => {
  it("reports zero spend clearly", () => {
    expect(buildSpendDigestHint(0, 5)).toBe("No Cursor spend recorded today.");
  });

  it("reports under / approaching / at-cap states", () => {
    expect(buildSpendDigestHint(1, 5)).toBe(
      "Under daily Cursor cap ($1 of $5).",
    );
    expect(buildSpendDigestHint(4, 5)).toBe(
      "Approaching daily Cursor cap ($4 of $5).",
    );
    expect(buildSpendDigestHint(5, 5)).toBe(
      "Daily Cursor budget at or over cap ($5 of $5).",
    );
    expect(buildSpendDigestHint(6.25, 5)).toBe(
      "Daily Cursor budget at or over cap ($6.25 of $5).",
    );
  });
});

describe("spendBreakdownToDigest", () => {
  it("maps Cursor day spend and ranks today's top tickets", () => {
    const digest = spendBreakdownToDigest({
      daySpendUsd: 1.6,
      monthSpendUsd: 10,
      cursorDayUsd: 1.5,
      cursorMonthUsd: 9,
      typesafeDayUsd: 0.1,
      typesafeMonthUsd: 1,
      tickets: [
        {
          ticketId: "GH-1",
          cursorUsd: 3,
          typesafeUsd: 0.1,
          dayCursorUsd: 0.4,
          dayTypesafeUsd: 0.05,
        },
        {
          ticketId: "GH-2",
          cursorUsd: 2,
          typesafeUsd: 0,
          dayCursorUsd: 1.1,
          dayTypesafeUsd: 0,
        },
        {
          ticketId: "GH-3",
          cursorUsd: 1,
          typesafeUsd: 0,
          dayCursorUsd: 0,
          dayTypesafeUsd: 0.1,
        },
      ],
    });

    expect(digest.dayUsd).toBe(1.5);
    expect(digest.topTickets).toEqual([
      { ticketId: "GH-2", usd: 1.1 },
      { ticketId: "GH-1", usd: 0.4 },
    ]);
    expect(digest.hint).toContain("Under daily Cursor cap");
    expect(isValidSpendDigest(digest)).toBe(true);
  });

  it("respects topN and dailyCapUsd overrides", () => {
    const digest = spendBreakdownToDigest(
      {
        daySpendUsd: 4.5,
        monthSpendUsd: 4.5,
        cursorDayUsd: 4.5,
        cursorMonthUsd: 4.5,
        typesafeDayUsd: 0,
        typesafeMonthUsd: 0,
        tickets: [
          {
            ticketId: "GH-A",
            cursorUsd: 3,
            typesafeUsd: 0,
            dayCursorUsd: 3,
            dayTypesafeUsd: 0,
          },
          {
            ticketId: "GH-B",
            cursorUsd: 1.5,
            typesafeUsd: 0,
            dayCursorUsd: 1.5,
            dayTypesafeUsd: 0,
          },
        ],
      },
      { topN: 1, dailyCapUsd: 5 },
    );

    expect(digest.topTickets).toEqual([{ ticketId: "GH-A", usd: 3 }]);
    expect(digest.hint).toContain("Approaching daily Cursor cap");
  });
});

describe("loadSpendDigest", () => {
  it("returns a valid zero digest when no budget file exists yet", async () => {
    await withIsolatedData(async () => {
      const digest = await loadSpendDigest();
      expect(digest).toEqual({
        dayUsd: 0,
        topTickets: [],
        hint: "No Cursor spend recorded today.",
      });
      expect(isValidSpendDigest(digest)).toBe(true);
    });
  });

  it("reads live budget/spend data into SpendDigest", async () => {
    await withIsolatedData(async () => {
      await recordPrSpend({
        cost: { chargedCents: 120 },
        ticketId: "GH-59",
      });
      await recordPrSpend({
        cost: { chargedCents: 30 },
        ticketId: "GH-47",
      });
      // TypeSafe-only ticket must not inflate dayUsd or topTickets (Cursor-only).
      await recordTypesafeSpend({
        inputTokens: 1_000_000,
        ticketId: "GH-Jev",
      });

      const digest = await loadSpendDigest();
      expect(digest.dayUsd).toBeCloseTo(1.5, 4);
      expect(digest.topTickets).toEqual([
        { ticketId: "GH-59", usd: 1.2 },
        { ticketId: "GH-47", usd: 0.3 },
      ]);
      expect(digest.hint.length).toBeGreaterThan(0);
      expect(digest.hint.length).toBeLessThanOrEqual(240);
      expect(isValidSpendDigest(digest)).toBe(true);
    });
  });
});
