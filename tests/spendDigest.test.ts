import { describe, expect, it } from "vitest";
import {
  isValidSpendDigest,
  parseSpendDigest,
  safeParseSpendDigest,
  SpendDigestSchema,
} from "../src/spendDigest.ts";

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
