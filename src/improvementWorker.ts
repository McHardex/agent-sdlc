/**
 * Improvement cycle after the 03:00 health check.
 * 04:00 leaves the health run time to finish. The 08:00 briefing carries the decision.
 */
import { inngest } from "./client.ts";
import { loadHealthState } from "./healthState.ts";
import { cycleFacts, planImprovement, withBottleneckWait } from "./improvementCycle.ts";
import { readJournal, recordJournal } from "./journal.ts";
import { log } from "./log.ts";
import { addProposal } from "./proposals.ts";
import { listProposals } from "./proposals.ts";
import { buildScoreboard } from "./scoreboard.ts";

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
  if (plan.add) {
    await addProposal({
      id: plan.add.id,
      title: plan.add.title,
      evidence: plan.add.evidence,
    });
  }
  await recordJournal({
    kind: "improvement_cycle",
    fields: {
      held: plan.held,
      proposal: plan.add?.id ?? "none",
    },
  });
  log.info("improve", "Improvement cycle finished", {
    held: plan.held,
    proposal: plan.add?.id ?? "none",
  });
  return plan;
}

export const improvementWorker = inngest.createFunction(
  {
    id: "improvement-cycle",
    triggers: [{ cron: "0 4 * * *" }],
  },
  async ({ step }) => {
    const plan = await step.run("improvement-cycle", () => runImprovementCycle());
    return { held: plan.held, proposal: plan.add?.id ?? "none" };
  },
);
