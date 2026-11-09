/**
 * Proves a reply can resume work.
 * Uses a private memory and a captured send, so it never starts a Cloud Agent
 * and never messages the operator.
 */
import type { JudgePort } from "./judge.ts";
import type { HumanReplyJudgment } from "./judge.ts";
import type { JobRecord, MemoryPort, NotifierPort } from "./ports.ts";
import { processHumanReply } from "./processHumanReply.ts";

const TICKET = "health/roundtrip#1";

function privateMemory(job: JobRecord): MemoryPort {
  const rows: JobRecord[] = [job];
  return {
    async saveJob(next) {
      rows.push(next);
    },
    async listJobs() {
      return [...rows];
    },
    async replaceJobs(next) {
      rows.splice(0, rows.length, ...next);
    },
  };
}

export async function runTelegramRoundTrip(): Promise<{ ok: boolean; detail: string }> {
  const titles: string[] = [];
  const notifier: NotifierPort = {
    async notify({ title }) {
      titles.push(title);
    },
  };
  const memory = privateMemory({
    eventId: "health-roundtrip-ask",
    status: "needs_you",
    detail: "Add one line to the README so the canary can see a pull request.",
    createdAt: new Date().toISOString(),
    ticketId: TICKET,
    repoUrl: "https://github.com/health/roundtrip.git",
  });
  const judgment: HumanReplyJudgment = {
    action: "resume_coding",
    ticketId: TICKET,
    note: "Add the line.",
    reason: "health:roundtrip",
  };
  const sent: string[] = [];
  try {
    const result = await processHumanReply({
      text: "Add the line.",
      source: "health-check",
      memory,
      judge: {} as JudgePort,
      notifier,
      judgmentOverride: judgment,
      send: async (events) => {
        const list = Array.isArray(events) ? events : [events];
        for (const event of list) {
          if (event && typeof event === "object" && "name" in event) {
            sent.push(String(event.name));
          }
        }
      },
    });
    const resumed = result.status === "resumed" && sent.includes("worker/ticket.received");
    return {
      ok: resumed && titles.length > 0,
      detail:
        resumed && titles.length > 0
          ? "Send, reply, and resume stayed on the factory path."
          : `status=${result.status} sent=${sent.join(",") || "none"} replies=${titles.length}`,
    };
  } catch (error) {
    return {
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}
