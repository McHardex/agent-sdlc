import { describe, expect, it } from "vitest";
import {
  isNeedsYouAskShell,
  taskTextForTicket,
} from "../src/processHumanReply/shared.ts";

describe("taskTextForTicket", () => {
  it("never prefers Setup blocked / Decision shells over a real ticket body", () => {
    const jobs = [
      {
        eventId: "1",
        status: "running" as const,
        detail:
          "McHardex/apod#19: Scan for tech debt. Cap 10 issues, top 3 must-fix.",
        createdAt: "2026-11-08T20:00:00.000Z",
        ticketId: "McHardex/apod#19",
      },
      {
        eventId: "2",
        status: "needs_you" as const,
        detail: "## Setup blocked\nKind: billing\n\nWhat happened\nEmpty balance.",
        createdAt: "2026-11-08T21:00:00.000Z",
        ticketId: "McHardex/apod#19",
      },
    ];
    const task = taskTextForTicket(
      jobs,
      "McHardex/apod#19",
      jobs[1]!.detail,
    );
    expect(isNeedsYouAskShell(task)).toBe(false);
    expect(task).toMatch(/Scan for tech debt/);
  });

  it("detects ask shells", () => {
    expect(isNeedsYouAskShell("## Setup blocked\nKind: auth")).toBe(true);
    expect(isNeedsYouAskShell("## Decision\nBlue or green?")).toBe(true);
    expect(isNeedsYouAskShell("McHardex/apod#19: real work")).toBe(false);
  });

  it("returns empty instead of a shell fallback", () => {
    const task = taskTextForTicket(
      [],
      "owner/repo#1",
      "## Setup blocked\nKind: billing\n\nWhat happened\nx",
    );
    expect(task).toBe("");
  });
});
