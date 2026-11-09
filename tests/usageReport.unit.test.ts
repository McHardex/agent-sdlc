import { describe, expect, it } from "vitest";
import { recordJournal } from "../src/journal.ts";
import { buildUsageReport } from "../src/usageReport.ts";
import { withIsolatedData } from "./helpers.ts";

describe("usage report", () => {
  it("counts runs, cheap-model share, and a 7-day trend", async () => {
    await withIsolatedData(async () => {
      const at = new Date().toISOString();
      await recordJournal({
        kind: "job_status",
        ticketId: "GH-1",
        stage: "coding",
        at,
        fields: { status: "running", modelId: "composer-2.5" },
      });
      await recordJournal({
        kind: "coder_start",
        ticketId: "GH-1",
        stage: "coding",
        at,
        fields: { reason: "start", agentId: "bc-1" },
      });
      await recordJournal({
        kind: "coder_run",
        ticketId: "GH-1",
        stage: "coding",
        at,
        fields: { usd: 0.4, minutes: 2, source: "minutes_estimate", status: "FINISHED" },
      });

      const report = await buildUsageReport(7);
      expect(report.tiles.calls).toBe(1);
      expect(report.tiles.avgMinutes).toBe(2);
      expect(report.tiles.costUsd).toBeCloseTo(0.4, 4);
      expect(report.tiles.cheapestShare).toBe(1);
      expect(report.modelMix[0]?.modelId).toBe("composer-2.5");
      expect(report.byReason).toEqual([{ reason: "start", count: 1 }]);
      expect(report.routing).toEqual([]);
      await recordJournal({
        kind: "coder_model",
        ticketId: "GH-2",
        stage: "classify",
        at,
        fields: { modelId: "claude-sonnet", band: "standard", reason: "judge:model:claude-sonnet" },
      });
      const withRoute = await buildUsageReport(7);
      expect(withRoute.routing).toEqual([
        { modelId: "claude-sonnet", band: "standard", reason: "judge:model:claude-sonnet", count: 1 },
      ]);
      expect(withRoute.modelMix.some((row) => row.modelId === "claude-sonnet" && row.calls === 1)).toBe(true);
      expect(report.trend).toHaveLength(7);
      expect(report.trend.at(-1)?.calls).toBe(1);
      expect(report.facts.some((f) => f.kind === "coder_run" && f.usd === 0.4)).toBe(true);
    });
  });
});
