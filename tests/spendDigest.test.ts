import { describe, expect, it } from "vitest";
import { recordPrSpend, recordTypesafeSpend } from "../src/budget.ts";
import {
  formatSpendTodayLine,
  getSpendDigest,
  isValidSpendDigest,
  parseSpendDigest,
  safeParseSpendDigest,
  spendBreakdownToDigest,
  spendDigestHint,
  SpendDigestSchema,
  SPEND_DIGEST_TOP_TICKETS,
  SPEND_TODAY_TITLE,
} from "../src/spendDigest.ts";
import { withIsolatedData } from "./helpers.ts";

const validDigest = {
  dayUsd: 1.25,
  topTickets: [
    { ticketId: "GH-59", usd: 0.8 },
    { ticketId: "GH-47", usd: 0.45 },
  ],
  hint: "Under daily cap.",
} as const;

describe("SpendDigest schema", () => {
  it("accepts a valid digest", () => {
    const digest = parseSpendDigest(validDigest);
    expect(digest).toEqual({
      dayUsd: 1.25,
      topTickets: [
        { ticketId: "GH-59", usd: 0.8 },
        { ticketId: "GH-47", usd: 0.45 },
      ],
      hint: "Under daily cap.",
    });
    expect(isValidSpendDigest(validDigest)).toBe(true);
  });

  it("accepts zero spend and an empty topTickets list", () => {
    expect(
      parseSpendDigest({
        dayUsd: 0,
        topTickets: [],
        hint: "No spend recorded today.",
      }),
    ).toEqual({
      dayUsd: 0,
      topTickets: [],
      hint: "No spend recorded today.",
    });
  });

  it("trims ticketId and hint", () => {
    expect(
      parseSpendDigest({
        dayUsd: 0.1,
        topTickets: [{ ticketId: "  GH-1  ", usd: 0.1 }],
        hint: "  OK  ",
      }),
    ).toEqual({
      dayUsd: 0.1,
      topTickets: [{ ticketId: "GH-1", usd: 0.1 }],
      hint: "OK",
    });
  });

  it("rejects missing fields", () => {
    expect(safeParseSpendDigest({}).success).toBe(false);
    expect(
      safeParseSpendDigest({ dayUsd: 1, topTickets: [] }).success,
    ).toBe(false);
    expect(
      safeParseSpendDigest({ dayUsd: 1, hint: "OK" }).success,
    ).toBe(false);
    expect(
      safeParseSpendDigest({ topTickets: [], hint: "OK" }).success,
    ).toBe(false);
  });

  it("rejects negative or non-finite dayUsd / ticket usd", () => {
    expect(
      safeParseSpendDigest({
        dayUsd: -0.01,
        topTickets: [],
        hint: "OK",
      }).success,
    ).toBe(false);
    expect(
      safeParseSpendDigest({
        dayUsd: Number.NaN,
        topTickets: [],
        hint: "OK",
      }).success,
    ).toBe(false);
    expect(
      safeParseSpendDigest({
        dayUsd: 1,
        topTickets: [{ ticketId: "GH-1", usd: -1 }],
        hint: "OK",
      }).success,
    ).toBe(false);
    expect(
      safeParseSpendDigest({
        dayUsd: Number.POSITIVE_INFINITY,
        topTickets: [],
        hint: "OK",
      }).success,
    ).toBe(false);
  });

  it("rejects empty or whitespace-only ticketId / hint", () => {
    expect(
      safeParseSpendDigest({
        dayUsd: 0,
        topTickets: [{ ticketId: "", usd: 0 }],
        hint: "OK",
      }).success,
    ).toBe(false);
    expect(
      safeParseSpendDigest({
        dayUsd: 0,
        topTickets: [{ ticketId: "   ", usd: 0 }],
        hint: "OK",
      }).success,
    ).toBe(false);
    expect(
      safeParseSpendDigest({
        dayUsd: 0,
        topTickets: [],
        hint: "",
      }).success,
    ).toBe(false);
    expect(
      safeParseSpendDigest({
        dayUsd: 0,
        topTickets: [],
        hint: "   ",
      }).success,
    ).toBe(false);
  });

  it("rejects oversized hint", () => {
    expect(
      safeParseSpendDigest({
        dayUsd: 0,
        topTickets: [],
        hint: "x".repeat(241),
      }).success,
    ).toBe(false);
  });

  it("rejects non-object / wrong-type input", () => {
    expect(safeParseSpendDigest(null).success).toBe(false);
    expect(safeParseSpendDigest("spend").success).toBe(false);
    expect(
      safeParseSpendDigest({
        dayUsd: "1",
        topTickets: [],
        hint: "OK",
      }).success,
    ).toBe(false);
    expect(
      safeParseSpendDigest({
        dayUsd: 1,
        topTickets: "GH-1",
        hint: "OK",
      }).success,
    ).toBe(false);
  });

  it("parseSpendDigest throws on invalid input", () => {
    expect(() =>
      parseSpendDigest({ dayUsd: -1, topTickets: [], hint: "OK" }),
    ).toThrow();
  });

  it("exposes SpendDigestSchema for compose/reuse", () => {
    expect(SpendDigestSchema.safeParse(validDigest).success).toBe(true);
  });
});

describe("spendDigestHint", () => {
  it("describes empty, under, approaching, and capped spend", () => {
    expect(spendDigestHint(0, 5)).toBe("No spend recorded today.");
    expect(spendDigestHint(1, 5)).toBe("Under daily cap.");
    expect(spendDigestHint(4, 5)).toBe("Approaching daily cap.");
    expect(spendDigestHint(5, 5)).toBe("Daily cap reached.");
    expect(spendDigestHint(6, 5)).toBe("Daily cap reached.");
  });
});

describe("spendBreakdownToDigest", () => {
  it("maps Cursor day spend and ranks today's tickets", () => {
    const digest = spendBreakdownToDigest({
      cursorDayUsd: 1.25,
      tickets: [
        { ticketId: "GH-47", dayCursorUsd: 0.45 },
        { ticketId: "GH-59", dayCursorUsd: 0.8 },
        { ticketId: "GH-0", dayCursorUsd: 0 },
      ],
    });
    expect(digest).toEqual({
      dayUsd: 1.25,
      topTickets: [
        { ticketId: "GH-59", usd: 0.8 },
        { ticketId: "GH-47", usd: 0.45 },
      ],
      hint: "Under daily cap.",
    });
    expect(isValidSpendDigest(digest)).toBe(true);
  });

  it("caps topTickets and ignores empty spend", () => {
    const tickets = Array.from({ length: SPEND_DIGEST_TOP_TICKETS + 2 }, (_, i) => ({
      ticketId: `GH-${i + 1}`,
      dayCursorUsd: SPEND_DIGEST_TOP_TICKETS + 2 - i,
    }));
    const digest = spendBreakdownToDigest({
      cursorDayUsd: 100,
      tickets,
    });
    expect(digest.topTickets).toHaveLength(SPEND_DIGEST_TOP_TICKETS);
    expect(digest.topTickets[0]?.ticketId).toBe("GH-1");
    expect(digest.hint).toBe("Daily cap reached.");
  });
});

describe("formatSpendTodayLine", () => {
  it("uses the exact operator title constant", () => {
    expect(SPEND_TODAY_TITLE).toBe("Spend today");
  });

  it("summarizes day spend, top tickets, and hint", () => {
    const line = formatSpendTodayLine({
      dayUsd: 1.25,
      topTickets: [
        { ticketId: "GH-59", usd: 0.8 },
        { ticketId: "GH-47", usd: 0.45 },
      ],
      hint: "Under daily cap.",
    });
    expect(line).toBe(
      "$1.25 · Top: GH-59, GH-47 · Under daily cap.",
    );
  });

  it("omits top tickets when none qualify", () => {
    expect(
      formatSpendTodayLine({
        dayUsd: 0,
        topTickets: [],
        hint: "No spend recorded today.",
      }),
    ).toBe("$0 · No spend recorded today.");
  });
});

describe("getSpendDigest", () => {
  it("returns an empty valid digest when the ledger is fresh", async () => {
    await withIsolatedData(async () => {
      const digest = await getSpendDigest();
      expect(digest).toEqual({
        dayUsd: 0,
        topTickets: [],
        hint: "No spend recorded today.",
      });
      expect(isValidSpendDigest(digest)).toBe(true);
    });
  });

  it("reads current budget paths into a valid SpendDigest", async () => {
    await withIsolatedData(async () => {
      await recordPrSpend({
        cost: { chargedCents: 80 },
        ticketId: "GH-59",
      });
      await recordPrSpend({
        cost: { chargedCents: 45 },
        ticketId: "GH-47",
      });
      // TypeSafe day spend must not inflate Cursor dayUsd / topTickets.
      await recordTypesafeSpend({
        inputTokens: 1_000_000,
        ticketId: "GH-47",
      });

      const digest = await getSpendDigest();
      expect(digest.dayUsd).toBeCloseTo(1.25, 4);
      expect(digest.topTickets).toEqual([
        { ticketId: "GH-59", usd: 0.8 },
        { ticketId: "GH-47", usd: 0.45 },
      ]);
      expect(digest.hint).toBe("Under daily cap.");
      expect(isValidSpendDigest(digest)).toBe(true);
      expect(formatSpendTodayLine(digest)).toBe(
        "$1.25 · Top: GH-59, GH-47 · Under daily cap.",
      );
    });
  });
});
