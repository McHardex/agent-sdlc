/**
 * Turn raw coder/infra failures into a structured needs_you ask (Manager LLM).
 * No keyword matching on error strings — the model classifies kind + writes copy.
 */
import { z } from "zod";
import { log } from "./log.ts";
import { managerLlmObject } from "./managerLlm.ts";

export const SETUP_BLOCKED_MARK = "## Setup blocked";

const BlockerAskSchema = z.object({
  /** Manager-chosen class of blocker (not matched by regex in code). */
  kind: z.enum(["billing", "auth", "capacity", "other"]),
  /** One short sentence: what failed. */
  whatHappened: z.string(),
  /** One short sentence: what the human should do. */
  whatYouDo: z.string(),
  /** One-line card summary. */
  summary: z.string(),
});

export type JobBlockerAsk = {
  kind: "billing" | "auth" | "capacity" | "other";
  whatHappened: string;
  whatYouDo: string;
  summary: string;
  /** Full detail stored on the job + parsed by notify. */
  detail: string;
};

export function formatSetupBlockedDetail(input: {
  kind: string;
  whatHappened: string;
  whatYouDo: string;
  ticketId?: string;
  attempts?: number;
}): string {
  return [
    SETUP_BLOCKED_MARK,
    `Kind: ${input.kind}`,
    "",
    "What happened",
    input.whatHappened.trim(),
    "",
    "What you should do",
    input.whatYouDo.trim(),
    "",
    input.ticketId ? `Ticket: ${input.ticketId}` : "",
    input.attempts != null ? `Tried ${input.attempts} times.` : "",
    "",
    "Reply here when ready and we will retry.",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

export function parseSetupBlockedDetail(detail: string): {
  kind: string;
  whatHappened: string;
  whatYouDo: string;
} | null {
  const raw = detail.replace(/\r\n/g, "\n").trim();
  if (!/^##\s*Setup blocked\b/im.test(raw)) return null;
  const kind = raw.match(/^Kind:\s*(.+)$/im)?.[1]?.trim() || "other";
  const happened = raw.match(
    /What happened\s*\n+([\s\S]*?)(?=\n+What you should do|\n+Ticket:|\n+Tried |\n+Reply |$)/i,
  )?.[1]
    ?.trim();
  const youDo = raw.match(
    /What you should do\s*\n+([\s\S]*?)(?=\n+Ticket:|\n+Tried |\n+Reply |$)/i,
  )?.[1]
    ?.trim();
  if (!happened || !youDo) return null;
  return { kind, whatHappened: happened, whatYouDo: youDo };
}

/**
 * Humanize a terminal job failure for needs_you notify + memory detail.
 */
export async function humanizeJobBlockerAsk(input: {
  rawError: string;
  ticketId?: string;
  attempts?: number;
}): Promise<JobBlockerAsk> {
  const raw = String(input.rawError || "").trim().slice(0, 2000);
  if (
    process.env.VITEST === "true" &&
    process.env.AGENT_SDLC_FORCE_BLOCKER_ASK !== "1"
  ) {
    const kind = "other" as const;
    const whatHappened = "Coding could not finish (setup or service error).";
    const whatYouDo =
      "Fix whatever blocked the Cloud Agent, then reply when you want us to try again.";
    return {
      kind,
      whatHappened,
      whatYouDo,
      summary: "Coding blocked — fix setup, then reply to retry",
      detail: formatSetupBlockedDetail({
        kind,
        whatHappened,
        whatYouDo,
        ...(input.ticketId ? { ticketId: input.ticketId } : {}),
        ...(input.attempts != null ? { attempts: input.attempts } : {}),
      }),
    };
  }

  try {
    const object = await managerLlmObject({
      system: [
        "You classify and explain Cloud Agent / coding failures for a phone operator.",
        "Read the raw error. Choose kind: billing (balance, payment, usage limit), auth (API key, unauthorized), capacity (seats/rate limits), or other.",
        "Write whatHappened and whatYouDo in plain English — short, no JSON, no invented causes.",
        "Never truncate ticket ids. summary ≤ 90 chars.",
        "Return JSON matching the schema.",
      ].join("\n"),
      schema: BlockerAskSchema,
      user: [
        input.ticketId ? `Ticket: ${input.ticketId}` : "Ticket: (unknown)",
        input.attempts != null ? `Failed attempts: ${input.attempts}` : "",
        "",
        "Raw error:",
        raw || "(empty)",
      ]
        .filter(Boolean)
        .join("\n"),
    });
    const kind = object.kind;
    const whatHappened =
      object.whatHappened.trim() || "Coding could not finish.";
    const whatYouDo =
      object.whatYouDo.trim() ||
      "Fix the blocker, then reply when you want us to retry.";
    const summary =
      object.summary.trim() || "Coding blocked — reply to retry";
    log.info("job-blocker", "Humanized coding failure ask", {
      ticket: input.ticketId ?? null,
      kind,
      summary: summary.slice(0, 90),
    });
    return {
      kind,
      whatHappened,
      whatYouDo,
      summary,
      detail: formatSetupBlockedDetail({
        kind,
        whatHappened,
        whatYouDo,
        ...(input.ticketId ? { ticketId: input.ticketId } : {}),
        ...(input.attempts != null ? { attempts: input.attempts } : {}),
      }),
    };
  } catch (error) {
    const err = error instanceof Error ? error.message : String(error);
    log.warn("job-blocker", "Could not humanize failure — soft fallback", {
      err: err.slice(0, 160),
    });
    const kind = "other" as const;
    const whatHappened = "Coding could not finish.";
    const whatYouDo =
      "Check Cloud Agent setup in Operator, then reply when you want a retry.";
    return {
      kind,
      whatHappened,
      whatYouDo,
      summary: "Coding blocked — check setup, then retry",
      detail: formatSetupBlockedDetail({
        kind,
        whatHappened,
        whatYouDo,
        ...(input.ticketId ? { ticketId: input.ticketId } : {}),
        ...(input.attempts != null ? { attempts: input.attempts } : {}),
      }),
    };
  }
}
