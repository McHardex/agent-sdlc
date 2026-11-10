import { describe, expect, it } from "vitest";
import type { JobRecord } from "../src/ports.ts";
import { agentIdsFromDoneJobs } from "../src/cloudAgentPrune.ts";

describe("cloudAgentPrune", () => {
  it("does not mark resume bookkeeping agents as prune candidates", () => {
    const jobs: JobRecord[] = [
      {
        eventId: "r1",
        status: "abandoned",
        detail: "human replied — resuming (desk)",
        createdAt: "2026-11-10T12:00:00Z",
        ticketId: "acme/app#1",
        agentId: "bc-1",
      },
    ];
    expect(agentIdsFromDoneJobs(jobs).has("bc-1")).toBe(false);
  });

  it("still marks a true abandon as done", () => {
    const jobs: JobRecord[] = [
      {
        eventId: "d1",
        status: "abandoned",
        detail: "operator gave up",
        createdAt: "2026-11-10T12:00:00Z",
        ticketId: "acme/app#2",
        agentId: "bc-2",
      },
    ];
    expect(agentIdsFromDoneJobs(jobs).get("bc-2")).toMatch(/abandoned/);
  });
});
