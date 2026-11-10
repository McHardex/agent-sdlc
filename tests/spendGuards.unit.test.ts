import { describe, expect, it } from "vitest";
import {
  getSpendBreakdown,
  getTicketSpend,
  resolveSpendUsd,
} from "../src/budget.ts";
import { meterCloudAgentRuns } from "../src/cloudAgentSpend.ts";
import {
  assertCanStartCloudAgent,
  assertCodingTask,
  isAgentCapError,
  isFactoryMessageNotTask,
  recordCloudAgentStart,
  resolveFollowUpAgentId,
  waiveCloudAgentCap,
} from "../src/cloudAgentLedger.ts";
import { taskTextForTicket } from "../src/processHumanReply/shared.ts";
import type { JobRecord } from "../src/ports.ts";
import { withIsolatedData } from "./helpers.ts";

function fakeCursorApi(input: {
  agents: { id: string; name: string; updatedAt: string }[];
  runs: Record<
    string,
    { id: string; status: string; createdAt: string; updatedAt: string; durationMs: number }[]
  >;
  chargedCents?: number;
}) {
  const calls: string[] = [];
  const fetchImpl = async (url: string) => {
    calls.push(url);
    const u = new URL(url);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200 });
    if (u.pathname === "/v1/agents") return json({ items: input.agents });
    const runs = u.pathname.match(/^\/v1\/agents\/([^/]+)\/runs$/);
    if (runs) return json({ items: input.runs[runs[1]!] ?? [] });
    if (/\/usage$/.test(u.pathname)) {
      return json({ cost: { chargedCents: input.chargedCents ?? 0 } });
    }
    return new Response("not found", { status: 404 });
  };
  return { fetchImpl, calls };
}

describe("spend guards", () => {
  it("estimates from run minutes when Cursor reports no cost", () => {
    expect(resolveSpendUsd({ cost: { chargedCents: 0 }, durationMs: 300_000 })).toEqual({
      amountUsd: 1,
      source: "minutes_estimate",
    });
    expect(resolveSpendUsd({ cost: { chargedCents: 42 }, durationMs: 300_000 })).toEqual({
      amountUsd: 0.42,
      source: "billed",
    });
  });

  it("meters each finished run once and attributes it to the ticket", async () => {
    await withIsolatedData(async () => {
      const now = new Date();
      const iso = (msAgo: number) => new Date(now.getTime() - msAgo).toISOString();
      const api = fakeCursorApi({
        agents: [
          { id: "bc-1", name: "acme/app#7: Add a button", updatedAt: iso(1_000) },
        ],
        runs: {
          "bc-1": [
            { id: "run-a", status: "FINISHED", createdAt: iso(700_000), updatedAt: iso(100_000), durationMs: 600_000 },
            { id: "run-b", status: "ERROR", createdAt: iso(90_000), updatedAt: iso(30_000), durationMs: 60_000 },
            { id: "run-c", status: "RUNNING", createdAt: iso(20_000), updatedAt: iso(1_000), durationMs: 19_000 },
          ],
        },
      });

      const first = await meterCloudAgentRuns({
        apiKey: "k",
        fetchImpl: api.fetchImpl,
        sinceIso: iso(3_600_000),
      });
      expect(first.metered).toBe(2);
      expect(first.addedUsd).toBeCloseTo(2.2, 4);

      const again = await meterCloudAgentRuns({ apiKey: "k", fetchImpl: api.fetchImpl });
      expect(again.metered).toBe(0);

      expect((await getTicketSpend("acme/app#7"))?.cursorUsd).toBeCloseTo(2.2, 4);
      expect((await getSpendBreakdown()).cursorMonthUsd).toBeCloseTo(2.2, 4);
    });
  });

  it("does not backfill runs that finished before the meter first ran", async () => {
    await withIsolatedData(async () => {
      const past = new Date(Date.now() - 600_000).toISOString();
      const api = fakeCursorApi({
        agents: [{ id: "bc-1", name: "GH-1: x", updatedAt: past }],
        runs: {
          "bc-1": [
            { id: "run-old", status: "FINISHED", createdAt: past, updatedAt: past, durationMs: 600_000 },
          ],
        },
      });
      const result = await meterCloudAgentRuns({ apiKey: "k", fetchImpl: api.fetchImpl });
      expect(result.metered).toBe(0);
      expect((await getSpendBreakdown()).cursorMonthUsd).toBe(0);
    });
  });

  it("resolveFollowUpAgentId prefers the caller id, then the ledger", async () => {
    await withIsolatedData(async () => {
      await recordCloudAgentStart({
        ticketId: "GH-9",
        agentId: "bc-ledger",
        reason: "start",
      });
      await expect(
        resolveFollowUpAgentId({ ticketId: "GH-9" }),
      ).resolves.toBe("bc-ledger");
      await expect(
        resolveFollowUpAgentId({ agentId: "bc-explicit", ticketId: "GH-9" }),
      ).resolves.toBe("bc-explicit");
    });
  });

  it("caps new Cloud Agents per ticket and lets the operator waive it", async () => {
    await withIsolatedData(async () => {
      await recordCloudAgentStart({ ticketId: "GH-1", agentId: "bc-1", reason: "start" });

      const err = await assertCanStartCloudAgent("GH-1").catch((e: unknown) => e);
      expect(isAgentCapError(err)).toBe(true);
      await expect(assertCanStartCloudAgent("GH-2")).resolves.toBeUndefined();

      expect(await waiveCloudAgentCap("GH-1")).toBe(1);
      await expect(assertCanStartCloudAgent("GH-1")).resolves.toBeUndefined();
    });
  });

  it("refuses factory alerts and bookkeeping notes as coding tasks", () => {
    expect(isFactoryMessageNotTask("## Setup blocked\nKind: billing")).toBe(true);
    expect(isFactoryMessageNotTask("human replied — resuming (telegram:button)")).toBe(true);
    expect(isFactoryMessageNotTask("https://github.com/a/b/pull/5")).toBe(true);
    expect(() => assertCodingTask("## Grill\nWhich color?")).toThrow(/not_a_coding_task/);
    expect(() => assertCodingTask("acme/app#7: Add a button\n\n## Goal\nShip it")).not.toThrow();
  });

  it("resume picks the ticket body, not the resume bookkeeping row", () => {
    const ticket = "acme/app#4: Fix top-3 design issues\n\n## Goal\nPolish the header";
    const jobs: JobRecord[] = [
      { eventId: "e1", status: "running", detail: ticket, createdAt: "2026-11-09T10:00:00Z", ticketId: "acme/app#4" },
      { eventId: "e1-n", status: "needs_you", detail: "## Setup blocked\nKind: billing", createdAt: "2026-11-09T10:05:00Z", ticketId: "acme/app#4" },
      { eventId: "e1-clear", status: "abandoned", detail: "human replied — resuming (telegram:button)", createdAt: "2026-11-09T10:10:00Z", ticketId: "acme/app#4" },
    ];
    expect(taskTextForTicket(jobs, "acme/app#4", "")).toBe(ticket);
  });
});
