/**
 * Improvement cycle after the 03:00 health check.
 * 04:00 leaves the health run time to finish. The decision lands on the Improvements tab.
 */
import { inngest } from "./client.ts";
import { loadHealthState } from "./healthState.ts";
import { cycleFacts, MAX_OPEN_PROPOSALS, planImprovement, withBottleneckWait } from "./improvementCycle.ts";
import { readJournal, recordJournal } from "./journal.ts";
import { log } from "./log.ts";
import { addProposal } from "./proposals.ts";
import { listProposals } from "./proposals.ts";
import { buildScoreboard } from "./scoreboard.ts";
import { skillMissDrafts, skillProofView } from "./skillProof.ts";
import { IMPROVEMENT_CRON } from "./factorySchedule.ts";

export { IMPROVEMENT_CRON };

export async function runImprovementCycle(now = Date.now()) {
  const since = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
  const [events, board, health, proposals] = await Promise.all([
    readJournal(since),
    buildScoreboard({ days: 7, nowMs: now }),
    loadHealthState(),
    listProposals(),
  ]);
  const night = health.nights[0];
  const healthFresh = night && now - Date.parse(night.at) < 2 * 24 * 60 * 60 * 1000;
  const stage = board.bottleneck
    ? board.stages.find((row) => row.stage === board.bottleneck?.stage)
    : undefined;
  const facts = withBottleneckWait(
    cycleFacts({
      board,
      events,
      ...(healthFresh && night && !night.ok
        ? { healthFailed: night.failed.filter((name) => name !== "fix_issue") }
        : {}),
    }),
    stage?.waitMs ?? 0,
  );
  const plan = planImprovement({ now, facts, proposals });
  for (const draft of plan.add) {
    await addProposal({
      id: draft.id,
      title: draft.title,
      evidence: draft.evidence,
    });
  }
  const proposalsNow = await listProposals();
  const room = MAX_OPEN_PROPOSALS - proposalsNow.filter((proposal) => proposal.status === "open").length;
  const skillAdd =
    room > 0 ? skillMissDrafts(await skillProofView(), proposalsNow).slice(0, room) : [];
  for (const draft of skillAdd) {
    await addProposal({
      id: draft.id,
      title: draft.title,
      evidence: draft.evidence,
    });
  }
  const proposal = [...plan.add, ...skillAdd].map((draft) => draft.id).join(",") || "none";
  await recordJournal({
    kind: "improvement_cycle",
    fields: {
      held: plan.held,
      proposal,
    },
  });
  const add = [...plan.add, ...skillAdd];
  const held = add.length > 0 ? "ready" : plan.held;
  log.info("improve", "Improvement cycle finished", {
    held,
    proposal,
  });
  return { add, held };
}

export const improvementWorker = inngest.createFunction(
  {
    id: "improvement-cycle",
    triggers: [{ cron: IMPROVEMENT_CRON }],
  },
  async ({ step }) => {
    const plan = await step.run("improvement-cycle", () => runImprovementCycle());
    return { held: plan.held, proposal: plan.add.map((draft) => draft.id).join(",") || "none" };
  },
);
