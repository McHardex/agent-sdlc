import { readFile, writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  estimateUsdFromTokens,
  getSpendBreakdown,
  getTodaySpendUsd,
  recordPrSpend,
} from "../src/budget.ts";
import { formatSpendSection } from "../src/humanBrief.ts";
import { htmlToPlain } from "../src/telegramFormat.ts";
import { getActive, workspaceBudgetPath } from "../src/workspace.ts";
import { withIsolatedData } from "./helpers.ts";

async function plainDigest(): Promise<string> {
  return htmlToPlain(await formatSpendSection());
}

describe("operator spend digest", () => {
  it("shows billed Cursor cents and the ticket", async () => {
    await withIsolatedData(async () => {
      await recordPrSpend({
        cost: { chargedCents: 50 },
        ticketId: "GH-1",
      });
      const plain = await plainDigest();
      expect(plain).toContain("Today: $0.5");
      expect(plain).toContain("GH-1");
      expect(plain).toContain("Cursor $0.5");
      expect(plain).not.toContain("Cost not settled yet");
    });
  });

  it("shows list-price cents as real Cursor spend", async () => {
    await withIsolatedData(async () => {
      await recordPrSpend({
        cost: { rawCostCents: 25 },
        ticketId: "GH-3",
      });
      const plain = await plainDigest();
      expect(plain).toContain("Today: $0.25");
      expect(plain).toContain("GH-3");
    });
  });

  it("hides a token estimate and says the cost is not settled", async () => {
    await withIsolatedData(async () => {
      const usage = { inputTokens: 3_000_000 };
      const guessed = estimateUsdFromTokens(usage);
      expect(guessed).toBe(1.5);
      await recordPrSpend({ usage, ticketId: "GH-9" });

      const plain = await plainDigest();
      expect(plain).toContain("Cost not settled yet");
      expect(plain).not.toContain("$1.5");
      expect(plain).not.toContain("GH-9");
      expect(await getTodaySpendUsd()).toBeCloseTo(1.5, 4);

      const spend = await getSpendBreakdown();
      expect(spend.cursorDayUsd).toBe(0);
      expect(spend.cursorEstimateDayUsd).toBeCloseTo(1.5, 4);
    });
  });

  it("prints the billed amount only when an estimate is also recorded", async () => {
    await withIsolatedData(async () => {
      await recordPrSpend({
        cost: { chargedCents: 50 },
        ticketId: "GH-1",
      });
      await recordPrSpend({
        usage: { inputTokens: 3_000_000 },
        ticketId: "GH-2",
      });

      const plain = await plainDigest();
      expect(plain).toContain("Today: $0.5");
      expect(plain).toContain("GH-1");
      expect(plain).not.toContain("GH-2");
      expect(plain).not.toContain("$1.5");
      expect(plain).toContain("Some runs are still unsettled");
      expect(await getTodaySpendUsd()).toBeCloseTo(2, 4);
    });
  });

  it("prints $0 when nothing has been recorded", async () => {
    await withIsolatedData(async () => {
      const plain = await plainDigest();
      expect(plain).toContain("Today: $0");
      expect(plain).not.toContain("Cost not settled yet");
      expect(await getTodaySpendUsd()).toBe(0);
    });
  });

  it("does not print $0 when usage returned no cents", async () => {
    await withIsolatedData(async () => {
      const recorded = await recordPrSpend({
        cost: { chargedCents: 0, rawCostCents: 0 },
        usage: { totalTokens: 0 },
      });
      expect(recorded.skipped).toBe(true);
      expect(recorded.addedUsd).toBe(0);

      const plain = await plainDigest();
      expect(plain).toMatch(/Cursor Cloud Agents\nToday: Cost not settled yet/);
      expect(plain).not.toMatch(/Cursor Cloud Agents\nToday: \$/);
      expect(await getTodaySpendUsd()).toBe(0);
    });
  });

  it("keeps an untagged legacy Cursor total visible", async () => {
    await withIsolatedData(async () => {
      const { workspaceId } = await getActive();
      const day = new Date().toISOString().slice(0, 10);
      const month = day.slice(0, 7);
      await writeFile(
        workspaceBudgetPath(workspaceId),
        JSON.stringify({
          day,
          daySpendUsd: 6.23,
          month,
          monthSpendUsd: 6.23,
          byVendor: {
            cursor: { daySpendUsd: 6.23, monthSpendUsd: 6.23 },
            typesafe: { daySpendUsd: 0, monthSpendUsd: 0 },
          },
          byTicket: {
            "GH-18": {
              cursorUsd: 6.23,
              typesafeUsd: 0,
              dayCursorUsd: 6.23,
              dayTypesafeUsd: 0,
              day,
              updatedAt: new Date().toISOString(),
            },
          },
        }),
      );

      const plain = await plainDigest();
      expect(plain).toContain("Today: $6.23");
      expect(plain).toContain("GH-18");
      expect(plain).not.toContain("Cost not settled yet");

      const raw = JSON.parse(
        await readFile(workspaceBudgetPath(workspaceId), "utf8"),
      ) as { byVendor: { cursor: { realDaySpendUsd?: number } } };
      expect(raw.byVendor.cursor.realDaySpendUsd).toBeUndefined();
    });
  });
});
