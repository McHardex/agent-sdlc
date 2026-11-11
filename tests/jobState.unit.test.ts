import { describe, expect, it } from "vitest";
import type { JobRecord } from "../src/ports.ts";
import {
  isResumeAbandonedJob,
  ticketRetainsCloudAgent,
} from "../src/jobState.ts";

describe("Cloud Agent retention", () => {
  it("treats resume bookkeeping as still owning an agent", () => {
    const resume: JobRecord = {
      eventId: "r1",
      status: "abandoned",
      detail: "human replied — resuming (telegram:button)",
      createdAt: "2026-11-10T12:00:00Z",
      ticketId: "acme/app#1",
      agentId: "bc-1",
    };
    expect(isResumeAbandonedJob(resume)).toBe(true);
    expect(ticketRetainsCloudAgent([resume], "acme/app#1")).toBe(true);
  });

  it("does not treat a finished abandon as resume", () => {
    const done: JobRecord = {
      eventId: "d1",
      status: "abandoned",
      detail: "gave up",
      createdAt: "2026-11-10T12:00:00Z",
      ticketId: "acme/app#2",
      agentId: "bc-2",
    };
    expect(isResumeAbandonedJob(done)).toBe(false);
    expect(ticketRetainsCloudAgent([done], "acme/app#2")).toBe(false);
  });
});
