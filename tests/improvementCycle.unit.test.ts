import { describe, expect, it } from "vitest";
import {
  cycleFacts,
  draftProposals,
  planImprovement,
  withBottleneckWait,
  type CycleFacts,
} from "../src/improvementCycle.ts";
import { messageSignals, plainMessage } from "../src/messageJournal.ts";
import type { JournalEvent } from "../src/journal.ts";
import { handleProposalReply } from "../src/proposalReply.ts";
import { addProposal, listProposals } from "../src/proposals.ts";
import type { Proposal } from "../src/proposals.ts";
import type { NotifierPort } from "../src/ports.ts";
import { withIsolatedData } from "./helpers.ts";

const NOW = Date.parse("2026-11-09T04:00:00.000Z");

function quiet(): CycleFacts {
  return {
    healthFailed: [],
    extraAgents: 0,
    ticketsWithoutPr: 0,
    bottleneckStage: null,
    bottleneckWaitMs: 0,
    strongModelPicks: 0,
    errorCounts: [],
    unansweredAlerts: 0,
    droppedAlerts: 0,
  };
}

function proposal(partial: Partial<Proposal> & Pick<Proposal, "id" | "status">): Proposal {
  return {
    at: "2026-11-09T04:00:00.000Z",
    title: partial.title ?? partial.id,
    evidence: partial.evidence ?? "evidence",
    ...partial,
  };
}

describe("improvement cycle", () => {
  it("proposes the repeated extra agents and skips a rejected id", () => {
    const facts = { ...quiet(), extraAgents: 3 };
    const plan = planImprovement({
      now: NOW,
      facts,
      proposals: [
        proposal({
          id: "waste:extra-agents:3",
          status: "rejected",
        }),
      ],
    });
    expect(plan.add).toEqual([]);
    expect(plan.held).toBe("nothing cleared the bar");
  });

  it("adds a new card beside an open one, and stops at five open", () => {
    const beside = planImprovement({
      now: NOW,
      facts: { ...quiet(), healthFailed: ["vitest"] },
      proposals: [proposal({ id: "open-one", status: "open" })],
    });
    expect(beside.add.map((draft) => draft.id)).toEqual(["health:vitest"]);

    const full = planImprovement({
      now: NOW,
      facts: { ...quiet(), healthFailed: ["vitest"] },
      proposals: [1, 2, 3, 4, 5].map((n) => proposal({ id: `open-${n}`, status: "open" })),
    });
    expect(full.add).toEqual([]);
    expect(full.held).toBe("five improvements are already open");
  });

  it("opens every qualifying card up to the cap of five", () => {
    const plan = planImprovement({
      now: NOW,
      facts: {
        ...quiet(),
        healthFailed: ["vitest"],
        extraAgents: 3,
        ticketsWithoutPr: 2,
        unansweredAlerts: 2,
        droppedAlerts: 2,
        strongModelPicks: 4,
      },
      proposals: [],
    });
    expect(plan.add).toHaveLength(5);
    expect(plan.add.map((draft) => draft.id)).toEqual([
      "health:vitest",
      "waste:extra-agents:3",
      "routing:strong:4",
      "messages:dropped:2",
      "messages:unanswered:2",
    ]);
    expect(plan.held).toBe("ready");
  });

  it("proposes a red health check and a 7-day review when the evidence remains", () => {
    const health = planImprovement({
      now: NOW,
      facts: { ...quiet(), healthFailed: ["vitest"] },
      proposals: [],
    });
    expect(health.add.map((draft) => draft.id)).toEqual(["health:vitest"]);

    const agreed = proposal({
      id: "health:vitest",
      status: "agreed",
      at: "2026-11-01T04:00:00.000Z",
      verdictAt: "2026-11-01T08:00:00.000Z",
      title: "Health check is red: vitest",
    });
    const review = planImprovement({
      now: NOW,
      facts: { ...quiet(), healthFailed: ["vitest"] },
      proposals: [agreed],
    });
    expect(review.add.map((draft) => draft.id)).toEqual(["review:health:vitest"]);
  });

  it("stays quiet when the week is calm", () => {
    const facts = cycleFacts({
      board: { waste: { extraAgents: 0, ticketsWithoutPr: 0, unfinishedCostUsd: 0 }, bottleneck: null },
      events: [],
    });
    expect(planImprovement({ now: NOW, facts: withBottleneckWait(facts, 0), proposals: [] }).held).toBe(
      "nothing cleared the bar",
    );
  });

  it("argues without deciding, and reject dismisses", async () => {
    await withIsolatedData(async () => {
      await addProposal({
        id: "health:vitest",
        title: "Health check is red: vitest",
        evidence: "The latest health check failed on vitest.",
      });
      const notes: string[] = [];
      const notify: NotifierPort = {
        async notify({ body }) {
          notes.push(body);
        },
      };
      const argued = await handleProposalReply({ text: "argue", notify });
      expect(argued.handled).toBe(true);
      expect(notes[0]).toMatch(/failed on vitest/);
      expect((await listProposals())[0]?.status).toBe("open");

      const decided: string[] = [];
      const rejected = await handleProposalReply({
        text: "reject",
        notify,
        decide: async (input) => {
          decided.push(input.action);
          const { recordProposalVerdict } = await import("../src/proposals.ts");
          const proposal = await recordProposalVerdict({
            id: input.id,
            status: "rejected",
            note: "test",
          });
          return proposal ? { proposal } : undefined;
        },
      });
      expect(rejected.handled).toBe(true);
      expect(decided).toEqual(["dismiss"]);
      expect((await listProposals())[0]?.status).toBe("rejected");
    });
  });

  it("treats two unreplied alerts as a proposal and ignores a briefing", () => {
    expect(plainMessage("token bot123:abcdefghijklmnop stays out")).not.toMatch(/abcdefghij/);
    const events: JournalEvent[] = [
      { at: "2026-11-09T01:00:00.000Z", kind: "notify_out", ticketId: "McHardex/app#1", fields: { title: "Needs you", text: "Pick a color", delivered: true } },
      { at: "2026-11-09T01:05:00.000Z", kind: "notify_out", ticketId: "McHardex/app#2", fields: { title: "PR ready", text: "Look", delivered: true } },
      { at: "2026-11-09T01:06:00.000Z", kind: "notify_out", fields: { title: "Morning briefing", text: "Digest", delivered: true } },
      { at: "2026-11-09T01:07:00.000Z", kind: "notify_out", ticketId: "McHardex/app#3", fields: { title: "Needs you", text: "failed", delivered: false } },
    ];
    expect(messageSignals(events)).toEqual({
      unanswered: ["McHardex/app#1", "McHardex/app#2"],
      dropped: 1,
    });
    const plan = planImprovement({
      now: NOW,
      facts: { ...quiet(), unansweredAlerts: 2 },
      proposals: [],
    });
    expect(plan.add.map((draft) => draft.id)).toEqual(["messages:unanswered:2"]);
  });

  it("ranks a long stage wait above a smaller waste signal", () => {
    const drafts = draftProposals(
      {
        ...quiet(),
        extraAgents: 2,
        bottleneckStage: "coding",
        bottleneckWaitMs: 5 * 60 * 60 * 1000,
      },
      [],
      NOW,
    );
    expect(drafts[0]?.id.startsWith("stage:")).toBe(true);
  });
});
