/**
 * Factory clocks. Workers import these cron strings so Telegram answers
 * and Inngest triggers cannot drift apart.
 * Times are UTC.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DAILY_CAP_USD, MONTHLY_CAP_USD, getTodaySpendUsd } from "./budget.ts";
import { latestByTicketId } from "./jobState.ts";
import type { JobRecord } from "./ports.ts";
import { getActive, getEffectiveSettings } from "./workspace.ts";

export const REVIEW_WATCH_CRON = "*/5 * * * *";
export const TICKET_INTAKE_CRON = "0 */4 * * *";
export const HEALTH_CRON = "0 3 * * *";
export const IMPROVEMENT_CRON = "0 4 * * *";
export const RADAR_CRON = "0 7 * * 5";
export const MORNING_BRIEFING_CRON = "0 8 * * 1-5";

type ScheduleRow = {
  id: string;
  cron: string;
  when: string;
  what: string;
  /** True for the night window (before the weekday morning digest). */
  overnight: boolean;
};

export const FACTORY_SCHEDULE: ScheduleRow[] = [
  {
    id: "review-watch",
    cron: REVIEW_WATCH_CRON,
    when: "every 5 minutes, including overnight",
    what: "Check open PRs for review comments and conflicts. Also clears stale jobs, reconciles merged PRs, compacts memory, prunes finished Cloud Agents, and meters spend.",
    overnight: false,
  },
  {
    id: "ticket-intake",
    cron: TICKET_INTAKE_CRON,
    when: "every 4 hours, including overnight",
    what: "Safety-net poll for labeled tickets. It skips when the factory is not running. Asking for intake in chat is the main path.",
    overnight: false,
  },
  {
    id: "health-nightly",
    cron: HEALTH_CRON,
    when: "03:00 UTC every day",
    what: "Nightly health check. The live canary and auto-fix issue run in production only, unless AGENT_SDLC_HEALTH_LIVE=1.",
    overnight: true,
  },
  {
    id: "improvement-cycle",
    cron: IMPROVEMENT_CRON,
    when: "04:00 UTC every day",
    what: "Reads the health result and the last 7 days, then writes improvement proposals. It does not write code.",
    overnight: true,
  },
  {
    id: "radar-read",
    cron: RADAR_CRON,
    when: "Friday 07:00 UTC",
    what: "Weekly trend read. It does not message you and it does not open an improvement card.",
    overnight: true,
  },
  {
    id: "morning-briefing",
    cron: MORNING_BRIEFING_CRON,
    when: "weekdays 08:00 UTC",
    what: "Morning digest on Telegram: what is waiting, in review, and in flight.",
    overnight: false,
  },
];

function isInfoAsk(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 400) return false;
  if (
    /\b(override|waive|pickup|retry|start it|resume the)\b/i.test(t) &&
    !/\b(what|when|which|scheduled|schedule|overnight)\b/i.test(t)
  ) {
    return false;
  }
  return (
    /\b(overnight|tonight|scheduled|schedule|cron|routines?)\b/i.test(t) ||
    /\bplanned to run\b/i.test(t) ||
    /\bwhat(?:'s| is| are).{0,48}\brun\b/i.test(t) ||
    /\b(daily|monthly) cap\b/i.test(t) ||
    /\bhow many (?:cloud agent )?seats\b/i.test(t) ||
    /\bwhat model\b/i.test(t) ||
    /\bhow (?:does|do) the (?:factory|notifier|pipeline) work\b/i.test(t)
  );
}

function plainRow(row: ScheduleRow): string {
  return `• ${row.when} (${row.cron}) — ${row.what}`;
}

function liveTail(runState: string, jobs: JobRecord[]): string {
  const latest = [...latestByTicketId(jobs).values()];
  const inFlight = latest.filter(
    (job) => job.ticketId && (job.status === "running" || job.status === "queued"),
  );
  const flight = inFlight.length
    ? `Already in flight: ${inFlight.map((job) => `${job.ticketId} (${job.status})`).join(", ")}.`
    : "Nothing is running or queued right now.";
  return [
    "Now:",
    `The factory is ${runState}.`,
    "Intake and new coding run only while it is running.",
    flight,
  ].join("\n");
}

function scheduleAnswer(runState: string, jobs: JobRecord[]): string {
  const night = FACTORY_SCHEDULE.filter((row) => row.overnight);
  const always = FACTORY_SCHEDULE.filter(
    (row) => !row.overnight && row.id !== "morning-briefing",
  );
  const morning = FACTORY_SCHEDULE.find((row) => row.id === "morning-briefing");
  return [
    "Overnight:",
    ...night.map(plainRow),
    "",
    "Through the night:",
    ...always.map(plainRow),
    "",
    morning ? "Morning:" : "",
    morning ? plainRow(morning) : "",
    "",
    liveTail(runState, jobs),
  ]
    .filter(Boolean)
    .join("\n");
}

function routinesAnswer(runState: string, jobs: JobRecord[]): string {
  return [
    "Routines:",
    ...FACTORY_SCHEDULE.map(plainRow),
    "",
    liveTail(runState, jobs),
  ].join("\n");
}

const agentsMdPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "AGENTS.md",
);

/** One `##` section from AGENTS.md, without the heading line. */
export async function readAgentsSection(heading: string): Promise<string | null> {
  let raw: string;
  try {
    raw = await readFile(agentsMdPath, "utf8");
  } catch {
    return null;
  }
  const wanted = heading.trim().toLowerCase();
  const parts = raw.split(/^## /m).slice(1);
  for (const part of parts) {
    const [titleLine, ...rest] = part.split("\n");
    if (titleLine?.trim().toLowerCase() !== wanted) continue;
    const body = rest.join("\n").trim();
    return body || null;
  }
  return null;
}

async function architectureAnswer(): Promise<string> {
  const brain = await readAgentsSection("Brain");
  const connections = await readAgentsSection("Connections");
  const fromMap = [brain, connections].filter(Boolean).join("\n\n");
  return (
    fromMap ||
    "The architecture map is AGENTS.md. It could not be read from disk."
  );
}

/**
 * Answer a factory-info question from clocks, caps, and job memory.
 * Null when the message is not one of those questions.
 */
export async function answerFactoryInfo(input: {
  text: string;
  jobs?: JobRecord[];
}): Promise<string | null> {
  const text = input.text.trim();
  if (!isInfoAsk(text)) return null;

  if (
    /\bhow (?:does|do) the (?:factory|notifier|pipeline) work\b/i.test(text) ||
    /\barchitecture\b/i.test(text) ||
    /\bhow (?:are|do) things connect\b/i.test(text)
  ) {
    return architectureAnswer();
  }

  if (/\bwhat model\b/i.test(text)) {
    const chosen = process.env.MANAGER_LLM_MODEL?.trim() || "composer-2.5";
    return `The notifier manager uses ${chosen}. That is the Cloud Agents id for Composer 2.5. Coding runs use a separate Cloud Agent model picked per ticket. Set MANAGER_LLM_MODEL to change the manager only.`;
  }

  if (/\bhow many (?:cloud agent )?seats\b/i.test(text)) {
    const settings = await getEffectiveSettings().catch(() => null);
    const seats = settings?.maxCloudAgentSeats;
    return seats
      ? `This workspace allows ${seats} Cloud Agent seat${seats === 1 ? "" : "s"} at once. Extra tickets wait in the queue.`
      : "Cloud Agent seats come from the workspace setting maxCloudAgentSeats (1–5).";
  }

  if (/\b(daily|monthly) cap\b/i.test(text)) {
    const spent = await getTodaySpendUsd().catch(() => null);
    const spentLine =
      spent == null ? "Today's spend could not be read." : `Today's recorded spend is $${spent.toFixed(2)}.`;
    return `Daily cap is $${DAILY_CAP_USD}. Monthly cap is $${MONTHLY_CAP_USD}. ${spentLine} You can waive the daily cap from chat until the end of the UTC day. Caps are DAILY_CAP_USD and MONTHLY_CAP_USD.`;
  }

  const active = await getActive().catch(() => null);
  const runState = active?.runState ?? "unknown";
  const jobs = input.jobs ?? [];
  if (/\b(overnight|tonight|tomorrow morning)\b/i.test(text)) {
    return scheduleAnswer(runState, jobs);
  }
  return routinesAnswer(runState, jobs);
}
