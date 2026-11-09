import { describe, expect, it } from "vitest";
import { buildCoderModelCatalog } from "../src/coderModelCatalog.ts";
import { recordJournal, readJournal } from "../src/journal.ts";
import { memory } from "../src/memory.ts";
import { decideProposal } from "../src/proposalActions.ts";
import { addProposal, listProposals, recordProposalVerdict } from "../src/proposals.ts";
import { buildScoreboard } from "../src/scoreboard.ts";
import { scriptedJudge } from "./helpers.ts";
import { withIsolatedData } from "./helpers.ts";

describe("coder model catalog", () => {
  const models = [
    { id: "composer-2.5", displayName: "Composer 2.5" },
    { id: "gemini-3.8-flash", displayName: "Gemini Flash" },
    { id: "claude-sonnet-5", displayName: "Sonnet" },
    { id: "gpt-5.3-codex", displayName: "Codex" },
    { id: "claude-opus-5-5", displayName: "Opus" },
    { id: "claude-opus-4-8", displayName: "Older Opus" },
    { id: "default", displayName: "Auto" },
  ];

  it("keeps one model per role, newest first, and skips Auto", () => {
    const catalog = buildCoderModelCatalog({ models });
    expect(catalog.map((o) => o.modelId)).toEqual([
      "composer-2.5",
      "gemini-3.8-flash",
      "claude-sonnet-5",
      "gpt-5.3-codex",
      "claude-opus-5-5",
    ]);
  });

  it("lets Judge pick a model by the task, not a fixed band", async () => {
    const judge = scriptedJudge();
    const catalog = buildCoderModelCatalog({ models });
    const allowlist = {
      cheap: "composer-2.5",
      standard: "claude-sonnet-5",
      strong: "claude-opus-5-5",
    };
    const heavy = await judge.chooseCoderModel({
      text: "Architect a multi-step redesign with Figma",
      allowlist,
      defaultBand: "cheap",
      catalog,
    });
    const small = await judge.chooseCoderModel({
      text: "Fix a typo in the README",
      allowlist,
      defaultBand: "strong",
      catalog,
    });
    expect(heavy.modelId).toBe("claude-opus-5-5");
    expect(heavy.reason).toBe("judge:model:claude-opus-5-5");
    expect(small.modelId).toBe("composer-2.5");
  });
});

describe("phase 0 journal and scoreboard", () => {
  it("records job changes and finds the waiting stage as the bottleneck", async () => {
    await withIsolatedData(async () => {
      const t0 = "2026-11-09T08:00:00.000Z";
      const t1 = "2026-11-09T08:10:00.000Z";
      await memory.saveJob({
        eventId: "e1",
        status: "running",
        detail: "acme/app#1: Add a button",
        createdAt: t0,
        ticketId: "acme/app#1",
        modelId: "composer-2.5",
      });
      await memory.saveJob({
        eventId: "e2",
        status: "needs_you",
        detail: "## Grill\nWhich color?",
        createdAt: t1,
        ticketId: "acme/app#1",
      });
      await recordJournal({
        kind: "coder_start",
        ticketId: "acme/app#1",
        stage: "coding",
        at: t0,
        fields: { agentId: "bc-1", reason: "start" },
      });
      await recordJournal({
        kind: "coder_run",
        ticketId: "acme/app#1",
        stage: "coding",
        at: t1,
        fields: { usd: 1.5, minutes: 8, source: "minutes_estimate" },
      });

      const events = await readJournal("2026-11-09T00:00:00.000Z");
      expect(events.map((e) => e.kind)).toEqual([
        "job_status",
        "job_status",
        "coder_start",
        "coder_run",
      ]);
      expect(events[0]?.fields.modelId).toBe("composer-2.5");

      const board = await buildScoreboard({
        days: 2,
        nowMs: Date.parse("2026-11-09T09:00:00.000Z"),
      });
      expect(board.ticketsStarted).toBe(1);
      expect(board.ticketsFinished).toBe(0);
      expect(board.needsYouStops).toBe(1);
      expect(board.costUsd).toBe(1.5);
      expect(board.waste.ticketsWithoutPr).toBe(1);
      expect(board.bottleneck?.stage).toBe("waiting_on_you");
    });
  });

  it("keeps a rejected proposal from being re-added", async () => {
    await withIsolatedData(async () => {
      await addProposal({
        id: "cap-reuse",
        title: "Reuse agents",
        evidence: "2 extra agents yesterday",
      });
      await recordProposalVerdict({
        id: "cap-reuse",
        status: "rejected",
        note: "Already shipping",
      });
      const again = await addProposal({
        id: "cap-reuse",
        title: "Reuse agents",
        evidence: "same",
      });
      expect(again.status).toBe("rejected");
      expect((await listProposals())).toHaveLength(1);
    });
  });

  it("dismisses an open proposal from the usage decision", async () => {
    await withIsolatedData(async () => {
      await addProposal({
        id: "ui-dismiss",
        title: "Stop opening a second agent",
        evidence: "A retry started another Cloud Agent",
      });
      const result = await decideProposal({ id: "ui-dismiss", action: "dismiss" });
      expect(result?.proposal.status).toBe("rejected");
      expect(result?.proposal.verdictNote).toBe("Dismissed from Improvements");
    });
  });
});
