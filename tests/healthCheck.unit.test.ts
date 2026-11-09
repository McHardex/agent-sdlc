import { describe, expect, it } from "vitest";
import { assertCanStartCloudAgent, recordCloudAgentStart } from "../src/cloudAgentLedger.ts";
import { runHealthCheck } from "../src/healthCheck.ts";
import { runTelegramRoundTrip } from "../src/healthRoundTrip.ts";
import {
  emptyHealthState,
  nextCanaryRepo,
  saveHealthState,
  type HealthState,
} from "../src/healthState.ts";
import { findStuckJobs } from "../src/stuckSweep.ts";
import type { JobRecord } from "../src/ports.ts";
import { withIsolatedData } from "./helpers.ts";

function job(partial: Pick<JobRecord, "status" | "ticketId"> & Partial<JobRecord>): JobRecord {
  return {
    eventId: partial.ticketId,
    detail: partial.detail ?? "work",
    createdAt: partial.createdAt ?? "2026-11-09T00:00:00.000Z",
    ...partial,
  };
}

const pass = async () => ({ ok: true, detail: "ok" });

describe("nightly health check", () => {
  it("flags a running job with no live agent and a question nobody can answer", () => {
    const stuck = findStuckJobs({
      repliesCanArrive: false,
      liveAgentIds: ["agent-live"],
      jobs: [
        job({ status: "running", ticketId: "McHardex/app#1", agentId: "agent-live" }),
        job({ status: "running", ticketId: "McHardex/app#2" }),
        job({ status: "running", ticketId: "McHardex/app#3", agentId: "agent-dead" }),
        job({ status: "needs_you", ticketId: "McHardex/app#4" }),
      ],
    });
    expect(stuck.map((row) => row.ticketId)).toEqual([
      "McHardex/app#2",
      "McHardex/app#3",
      "McHardex/app#4",
    ]);
  });

  it("alternates the canary repos", () => {
    expect(nextCanaryRepo()).toBe("McHardex/rickandmorty");
    expect(nextCanaryRepo("McHardex/rickandmorty")).toBe("McHardex/apod");
    expect(nextCanaryRepo("McHardex/apod")).toBe("McHardex/rickandmorty");
  });

  it("does not open a canary or a fix issue from dev", async () => {
    const opened: string[] = [];
    const { report } = await runHealthCheck({
      allowLiveSideEffects: false,
      repliesCanArrive: true,
      jobs: [],
      state: emptyHealthState(),
      codingRepo: "McHardex/agent-sdlc",
      runCommand: async () => ({ ok: false, detail: "boom" }),
      roundTrip: pass,
      openIssue: async (issue) => {
        opened.push(issue.repo);
        return { url: "https://github.com/McHardex/agent-sdlc/issues/1", ticketId: "McHardex/agent-sdlc#1" };
      },
      closeCanary: async () => ({ ok: true, detail: "closed" }),
    });
    expect(report.ok).toBe(false);
    expect(report.failed).toContain("vitest");
    expect(opened).toEqual([]);
    expect(report.checks.find((check) => check.name === "canary")?.detail).toMatch(/production/);
  });

  it("opens one fix issue for a red production night and does not repeat it", async () => {
    const opened: string[] = [];
    const first = await runHealthCheck({
      allowLiveSideEffects: true,
      repliesCanArrive: true,
      jobs: [],
      state: emptyHealthState(),
      codingRepo: "McHardex/agent-sdlc",
      runCommand: async (name) => ({ ok: name !== "vitest", detail: name }),
      roundTrip: pass,
      openIssue: async (issue) => {
        opened.push(`${issue.labels.join(",")} ${issue.repo}`);
        return {
          url: `https://github.com/${issue.repo}/issues/2`,
          ticketId: `${issue.repo}#2`,
        };
      },
      closeCanary: async () => ({ ok: true, detail: "closed" }),
    });
    expect(opened).toEqual(["agent,self-improve McHardex/agent-sdlc"]);
    expect(first.state.openCanary).toBeUndefined();
    const second = await runHealthCheck({
      allowLiveSideEffects: true,
      repliesCanArrive: true,
      jobs: [],
      state: first.state,
      codingRepo: "McHardex/agent-sdlc",
      runCommand: async (name) => ({ ok: name !== "vitest", detail: name }),
      roundTrip: pass,
      openIssue: async (issue) => {
        opened.push(issue.repo);
        return { url: `https://github.com/${issue.repo}/issues/3`, ticketId: `${issue.repo}#3` };
      },
      closeCanary: async () => ({ ok: true, detail: "closed" }),
    });
    expect(opened).toEqual(["agent,self-improve McHardex/agent-sdlc"]);
    expect(second.report.fixIssue).toBe("already open");
  });

  it("opens one canary when the local checks pass, then closes it the next night", async () => {
    const opened: string[] = [];
    const closed: string[] = [];
    const first = await runHealthCheck({
      now: Date.parse("2026-11-09T03:00:00.000Z"),
      allowLiveSideEffects: true,
      repliesCanArrive: true,
      jobs: [],
      state: emptyHealthState(),
      codingRepo: "McHardex/agent-sdlc",
      runCommand: pass,
      roundTrip: pass,
      openIssue: async (issue) => {
        opened.push(issue.repo);
        return {
          url: `https://github.com/${issue.repo}/issues/7`,
          ticketId: `${issue.repo}#7`,
        };
      },
      closeCanary: async () => ({ ok: true, detail: "closed" }),
    });
    expect(first.report.ok).toBe(true);
    expect(opened).toEqual(["McHardex/rickandmorty"]);
    expect(first.state.openCanary?.ticketId).toBe("McHardex/rickandmorty#7");

    const second = await runHealthCheck({
      now: Date.parse("2026-11-10T03:00:00.000Z"),
      allowLiveSideEffects: true,
      repliesCanArrive: true,
      jobs: [
        job({
          status: "pr_opened",
          ticketId: "McHardex/rickandmorty#7",
          detail: "https://github.com/McHardex/rickandmorty/pull/8",
        }),
      ],
      state: first.state,
      runCommand: pass,
      roundTrip: pass,
      openIssue: async (issue) => {
        opened.push(issue.repo);
        return { url: `https://github.com/${issue.repo}/issues/9`, ticketId: `${issue.repo}#9` };
      },
      closeCanary: async (target) => {
        closed.push(target.issueUrl);
        return { ok: true, detail: "Closed the canary pull request and issue." };
      },
    });
    expect(closed).toEqual(["https://github.com/McHardex/rickandmorty/issues/7"]);
    expect(second.state.openCanary).toBeUndefined();
    expect(second.report.checks.find((check) => check.name === "canary")?.ok).toBe(true);
  });

  it("ends stabilization after three nights that each finished a canary", async () => {
    let state: HealthState = emptyHealthState();
    for (let night = 0; night < 3; night++) {
      const result = await runHealthCheck({
        now: Date.parse("2026-11-09T03:00:00.000Z") + night * 86_400_000,
        allowLiveSideEffects: true,
        repliesCanArrive: true,
        jobs: state.openCanary
          ? [job({
              status: "pr_opened",
              ticketId: state.openCanary.ticketId,
              detail: "https://github.com/McHardex/rickandmorty/pull/3",
            })]
          : [],
        state,
        runCommand: pass,
        roundTrip: pass,
        openIssue: async (issue) => ({
          url: `https://github.com/${issue.repo}/issues/${night + 1}`,
          ticketId: `${issue.repo}#${night + 1}`,
        }),
        closeCanary: async () => ({ ok: true, detail: "closed" }),
      });
      state = result.state;
    }
    expect(state.stabilization).toBe("ended");
  });

  it("holds a canary ticket to one Cloud Agent", async () => {
    await withIsolatedData(async () => {
      await saveHealthState({
        ...emptyHealthState(),
        openCanary: {
          repo: "McHardex/apod",
          issueUrl: "https://github.com/McHardex/apod/issues/4",
          ticketId: "McHardex/apod#4",
          openedAt: "2026-11-09T03:00:00.000Z",
        },
      });
      await recordCloudAgentStart({
        ticketId: "McHardex/apod#4",
        agentId: "agent-1",
        reason: "start",
      });
      await expect(assertCanStartCloudAgent("McHardex/apod#4")).rejects.toThrow(/max 1/);
    });
  });

  it("resumes a reply without messaging anyone", async () => {
    await withIsolatedData(async () => {
      const result = await runTelegramRoundTrip();
      expect(result.ok).toBe(true);
    });
  });
});
