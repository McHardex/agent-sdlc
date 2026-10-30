import type { MemoryPort, NotifierPort } from "./ports.ts";
import { latestByTicketId } from "./jobState.ts";

/** One digest from memory: PRs ready, needs-you, budget pauses (latest status only). */
export async function sendMorningBriefing({
  memory,
  notifier,
}: {
  memory: MemoryPort;
  notifier: NotifierPort;
}): Promise<void> {
  const jobs = await memory.listJobs();
  const latest = [...latestByTicketId(jobs).values()];

  // Rows without ticketId still count once each (demos / edge cases).
  const orphans = jobs.filter((job) => !job.ticketId);
  const snapshot = [...latest, ...orphans];

  const ready = snapshot.filter((job) => job.status === "pr_opened");
  const needsYou = snapshot.filter((job) => job.status === "needs_you");
  const paused = snapshot.filter((job) => job.status === "paused_budget");
  const queued = snapshot.filter((job) => job.status === "queued");
  const running = snapshot.filter((job) => job.status === "running");

  const lines = [
    "Morning briefing",
    "",
    `Tracked tickets: ${latest.length}`,
    `Running now: ${running.length}`,
    `Queued: ${queued.length}`,
    `Ready for your review: ${ready.length}`,
    `Needs your decision: ${needsYou.length}`,
    `Paused for budget: ${paused.length}`,
  ];

  if (ready.length > 0) {
    lines.push("", "PRs:");
    for (const job of ready) {
      const who = job.ticketId ? `${job.ticketId}: ` : "";
      lines.push(`- ${who}${job.detail}`);
    }
  }

  if (queued.length > 0) {
    lines.push("", "Queued:");
    for (const job of queued) {
      lines.push(`- ${job.ticketId ?? job.eventId}`);
    }
  }

  if (needsYou.length > 0) {
    lines.push("", "Waiting on you:");
    for (const job of needsYou) {
      lines.push(`- ${job.ticketId ?? job.eventId} (${job.detail})`);
    }
  }

  await notifier.notify({
    title: "Morning briefing",
    body: lines.join("\n"),
  });
}
