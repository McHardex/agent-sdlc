/**
 * Live NL stress for understand-first brief chat (Manager LLM → processHumanReply).
 * Does not kick a real Cloud Agent — coder.followUp is stubbed and recorded.
 * Memory is filtered to drop stale needs_you so idle brief path is exercised.
 */
import "dotenv/config";
import { processHumanReply } from "./processHumanReply.ts";
import { memory } from "./memory.ts";
import { loadPlugs } from "./plugs.ts";
import { loadLastBrief } from "./lastBrief.ts";
import { saveBriefThread } from "./briefThread.ts";
import type { CloudAgentCoderPort, JobRecord, MemoryPort, NotifierPort } from "./ports.ts";

type Case = {
  id: string;
  text: string;
  expect: {
    statusIncludes?: string[];
    titleIncludes?: string;
    noFollowUp?: boolean;
    followUp?: boolean;
  };
};

const CASES: Case[] = [
  {
    id: "status",
    text: "Anything running now?",
    expect: { statusIncludes: ["status"], noFollowUp: true },
  },
  {
    id: "answer-pr24",
    text: "What is PR 24 actually changing about the checkout CTA?",
    expect: {
      statusIncludes: ["brief_answer"],
      titleIncludes: "GH-23",
      noFollowUp: true,
    },
  },
  {
    id: "close-pr",
    text: "Can you close the PR for GH-23 for me?",
    expect: {
      statusIncludes: ["brief_answer"],
      noFollowUp: true,
    },
  },
  {
    id: "ambiguous",
    text: "tell me more about that one",
    expect: {
      statusIncludes: ["brief_clarify", "brief_answer"],
      noFollowUp: true,
    },
  },
  {
    id: "continue-mocks",
    text: "On GH-23, from this chat change it to use mocks instead of real API calls",
    expect: {
      statusIncludes: ["brief_continued"],
      followUp: true,
    },
  },
  {
    id: "thanks",
    text: "thanks",
    expect: { statusIncludes: ["status", "ignored"], noFollowUp: true },
  },
];

/** Idle brief path only — drop needs_you / running noise from stress jobs. */
function idleBriefMemory(base: MemoryPort, briefTickets: Set<string>): MemoryPort {
  return {
    async listJobs() {
      const jobs = await base.listJobs();
      return jobs.filter((job) => {
        if (!job.ticketId || !briefTickets.has(job.ticketId)) return false;
        return (
          job.status === "pr_opened" ||
          job.status === "pr_paused" ||
          job.status === "done" ||
          job.status === "failed"
        );
      });
    },
    async saveJob(_job: JobRecord) {
      // Don't pollute real memory during stress continue_pr.
    },
    async replaceJobs(_jobs: JobRecord[]) {
      // no-op for stress
    },
  };
}

async function main() {
  const brief = await loadLastBrief();
  if (!brief?.items.length) {
    console.error("FAIL: no lastBrief.json — send a briefing first");
    process.exit(1);
  }

  await saveBriefThread({ turns: [], updatedAt: new Date().toISOString() });

  const plugs = await loadPlugs();
  const briefTickets = new Set(brief.items.map((i) => i.ticketId));
  const mem = idleBriefMemory(memory, briefTickets);

  const notes: Array<{ title: string; body: string }> = [];
  const followUps: Array<{ comment: string; agentId?: string }> = [];

  const notifier: NotifierPort = {
    async notify(n) {
      notes.push({ title: n.title, body: n.body });
      console.log("\n--- NOTIFY ---");
      console.log("TITLE:", n.title);
      console.log(n.body.slice(0, 600));
      console.log("---");
    },
  };

  const coder: CloudAgentCoderPort = {
    async startTask() {
      throw new Error("stress stub: startTask not used");
    },
    async followUp(input) {
      followUps.push({
        comment: input.comment,
        agentId: input.agentId,
      });
      return { pushed: true };
    },
    async steer() {
      return { delivery: "queued" };
    },
  };

  const results: Array<{
    id: string;
    text: string;
    status: string;
    detail?: string;
    ok: boolean;
    note?: string;
  }> = [];

  for (const c of CASES) {
    notes.length = 0;
    followUps.length = 0;
    if (c.id === "ambiguous") {
      await saveBriefThread({ turns: [], updatedAt: new Date().toISOString() });
    }

    const out = await processHumanReply({
      text: c.text,
      source: "webhook",
      memory: mem,
      judge: plugs.judge,
      notifier,
      coder,
    });

    const last = notes[notes.length - 1];
    let ok = true;
    let note = "";

    if (c.expect.statusIncludes?.length) {
      ok =
        ok &&
        c.expect.statusIncludes.some((s) =>
          out.status.toLowerCase().includes(s.toLowerCase()),
        );
      if (!ok) note += `status=${out.status}; `;
    }
    if (c.expect.titleIncludes && last) {
      const hit = last.title.includes(c.expect.titleIncludes);
      ok = ok && hit;
      if (!hit) note += `title=${last.title}; `;
    }
    if (c.expect.noFollowUp) {
      ok = ok && followUps.length === 0;
      if (followUps.length) note += `unexpected followUp; `;
    }
    if (c.expect.followUp) {
      ok = ok && followUps.length > 0;
      if (!followUps.length) note += `missing followUp; `;
    }
    if (c.id === "close-pr" && last) {
      const refuses =
        /cannot close|can't close|do not close|won't close|not able to close|can't merge|cannot merge/i.test(
          last.body,
        );
      ok = ok && refuses && followUps.length === 0;
      if (!refuses) note += "close reply missing refuse; ";
    }

    results.push({
      id: c.id,
      text: c.text,
      status: out.status,
      detail: out.detail,
      ok,
      note: note || undefined,
    });

    console.log(
      JSON.stringify(
        {
          id: c.id,
          ok,
          status: out.status,
          detail: out.detail,
          followUps: followUps.length,
          note: note || null,
        },
        null,
        0,
      ),
    );
  }

  const passed = results.filter((r) => r.ok).length;
  console.log("\n=== NL brief stress ===");
  console.log(
    `brief items=${brief.items.length} sentAt=${brief.sentAt} passed=${passed}/${results.length}`,
  );
  for (const r of results) {
    console.log(
      `${r.ok ? "PASS" : "FAIL"} ${r.id} → ${r.status}${r.detail ? ` (${r.detail})` : ""}${r.note ? ` :: ${r.note}` : ""}`,
    );
  }

  if (passed < results.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
