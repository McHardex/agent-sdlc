/**
 * Jobs the nightly check should surface.
 * A running row with no live agent, or a needs_you whose reply can never arrive.
 */
import { latestByTicketId } from "./jobState.ts";
import type { JobRecord } from "./ports.ts";

export type StuckJob = {
  ticketId: string;
  status: "running" | "needs_you";
  reason: "no_live_agent" | "reply_cannot_arrive";
};

export function findStuckJobs(input: {
  jobs: JobRecord[];
  /** When set, a running agent id missing from this list is not live. */
  liveAgentIds?: string[];
  repliesCanArrive: boolean;
}): StuckJob[] {
  const live = input.liveAgentIds ? new Set(input.liveAgentIds) : undefined;
  const stuck: StuckJob[] = [];
  for (const job of latestByTicketId(input.jobs).values()) {
    if (!job.ticketId) continue;
    if (job.status === "running") {
      const noAgent = !job.agentId;
      const agentGone = !!job.agentId && !!live && !live.has(job.agentId);
      if (noAgent || agentGone) {
        stuck.push({
          ticketId: job.ticketId,
          status: "running",
          reason: "no_live_agent",
        });
      }
    } else if (job.status === "needs_you" && !input.repliesCanArrive) {
      stuck.push({
        ticketId: job.ticketId,
        status: "needs_you",
        reason: "reply_cannot_arrive",
      });
    }
  }
  return stuck;
}
