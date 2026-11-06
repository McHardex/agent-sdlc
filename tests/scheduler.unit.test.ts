import { describe, expect, it } from "vitest";
import {
  judgeIndependence,
  pickNextQueued,
  rankQueued,
} from "../src/scheduler.ts";
import type { JobRecord } from "../src/ports.ts";

function job(
  partial: Partial<JobRecord> & Pick<JobRecord, "eventId" | "status" | "detail">,
): JobRecord {
  return {
    createdAt: partial.createdAt ?? "2026-11-02T12:00:00.000Z",
    ...partial,
  };
}

describe("scheduler", () => {
  it("ranks P0 before P1 before P2", () => {
    const ranked = rankQueued([
      job({
        eventId: "a",
        status: "queued",
        detail: "low",
        ticketId: "GH-2",
        priority: "P2",
        createdAt: "2026-11-02T12:00:00.000Z",
      }),
      job({
        eventId: "b",
        status: "queued",
        detail: "high",
        ticketId: "GH-1",
        priority: "P0",
        createdAt: "2026-11-02T12:01:00.000Z",
      }),
      job({
        eventId: "c",
        status: "queued",
        detail: "mid",
        ticketId: "GH-3",
        priority: "P1",
        createdAt: "2026-11-02T11:00:00.000Z",
      }),
    ]);
    expect(ranked.map((j) => j.ticketId)).toEqual(["GH-1", "GH-3", "GH-2"]);
  });

  it("blocks same ticket and explicit depends-on", () => {
    const running = [
      job({
        eventId: "r",
        status: "running",
        detail: "coding",
        ticketId: "GH-10",
        createdAt: "2026-11-02T12:00:00.000Z",
      }),
    ];
    expect(
      judgeIndependence({
        candidate: { ticketId: "GH-10", detail: "more" },
        running,
      }).ok,
    ).toBe(false);
    expect(
      judgeIndependence({
        candidate: {
          ticketId: "GH-11",
          detail: "Depends on GH-10 for the schema export",
        },
        running,
      }).ok,
    ).toBe(false);
    expect(
      judgeIndependence({
        candidate: { ticketId: "GH-12", detail: "Unrelated typo fix" },
        running,
      }).ok,
    ).toBe(true);
  });

  it("ranks review and promote ahead of new work", () => {
    const ranked = rankQueued([
      job({
        eventId: "n",
        status: "queued",
        detail: "new",
        ticketId: "GH-N",
        priority: "P0",
        queueKind: "new",
        createdAt: "2026-11-02T12:00:00.000Z",
      }),
      job({
        eventId: "p",
        status: "queued",
        detail: "promote",
        ticketId: "GH-P",
        priority: "P2",
        queueKind: "promote",
        createdAt: "2026-11-02T12:02:00.000Z",
      }),
      job({
        eventId: "r",
        status: "queued",
        detail: "review",
        ticketId: "GH-R",
        priority: "P2",
        queueKind: "review",
        createdAt: "2026-11-02T12:03:00.000Z",
      }),
    ]);
    expect(ranked.map((j) => j.ticketId)).toEqual(["GH-R", "GH-P", "GH-N"]);
  });

  it("pickNextQueued skips dependents and prefers higher priority", () => {
    // Injected clock — ages are relative to `now`, never wall-clock / calendar dates.
    const now = 1_700_000_000_000;
    const jobs: JobRecord[] = [
      job({
        eventId: "run",
        status: "running",
        detail: "base",
        ticketId: "GH-A",
        repoUrl: "https://github.com/example/test.git",
        agentId: "bc-alive",
        createdAt: new Date(now).toISOString(),
      }),
      job({
        eventId: "dep",
        status: "queued",
        detail: "Blocked by GH-A until merge",
        ticketId: "GH-B",
        priority: "P0",
        repoUrl: "https://github.com/example/test.git",
        createdAt: new Date(now - 60_000).toISOString(),
      }),
      job({
        eventId: "ok",
        status: "queued",
        detail: "Tiny docs fix",
        ticketId: "GH-C",
        priority: "P1",
        repoUrl: "https://github.com/example/test.git",
        createdAt: new Date(now - 30_000).toISOString(),
      }),
    ];
    const next = pickNextQueued({ jobs, now });
    expect(next?.ticketId).toBe("GH-C");
  });
});
