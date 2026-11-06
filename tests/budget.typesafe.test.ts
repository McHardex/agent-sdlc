import { describe, expect, it } from "vitest";
import {
  estimateTypesafeUsd,
  getSpendBreakdown,
  recordPrSpend,
  recordTypesafeSpend,
} from "../src/budget.ts";
import { createTypeSafeJudge } from "../src/typeSafeJudge.ts";
import { withJudgeSpendTicket } from "../src/judgeSpendContext.ts";
import { withIsolatedData } from "./helpers.ts";

describe("TypeSafe / Judge spend ledger", () => {
  it("prices input tokens at list rate", () => {
    expect(estimateTypesafeUsd(1_000_000)).toBeCloseTo(0.042, 5);
    expect(estimateTypesafeUsd(0)).toBe(0);
  });

  it("splits Cursor vs TypeSafe and attributes tickets", async () => {
    await withIsolatedData(async () => {
      await recordPrSpend({
        cost: { chargedCents: 50 },
        ticketId: "GH-1",
      });
      await recordTypesafeSpend({
        inputTokens: 1_000_000,
        ticketId: "GH-1",
      });
      await recordTypesafeSpend({
        inputTokens: 500_000,
        ticketId: "GH-2",
      });

      const spend = await getSpendBreakdown();
      expect(spend.cursorMonthUsd).toBeCloseTo(0.5, 4);
      expect(spend.typesafeMonthUsd).toBeCloseTo(0.063, 4);
      expect(spend.monthSpendUsd).toBeCloseTo(0.563, 3);

      const gh1 = spend.tickets.find((t) => t.ticketId === "GH-1");
      expect(gh1?.cursorUsd).toBeCloseTo(0.5, 4);
      expect(gh1?.typesafeUsd).toBeCloseTo(0.042, 4);
    });
  });

  it("records usage from TypeSafe responses onto the active ticket", async () => {
    await withIsolatedData(async () => {
      const judge = createTypeSafeJudge({
        systemOne: async () => ({
          answers: {
            label: { type: "choice", choice: "ready_to_code", confidence: 0.9 },
            priority: { type: "choice", choice: "P1", confidence: 0.9 },
          },
          usage: { input_tokens: 2_000_000, output_tokens: 10 },
        }),
      });

      await withJudgeSpendTicket("GH-9", async () => {
        await judge.classify({ text: "Add a button" });
      });

      const spend = await getSpendBreakdown();
      expect(spend.typesafeMonthUsd).toBeCloseTo(0.084, 4);
      const row = spend.tickets.find((t) => t.ticketId === "GH-9");
      expect(row?.typesafeUsd).toBeCloseTo(0.084, 4);
    });
  });
});
