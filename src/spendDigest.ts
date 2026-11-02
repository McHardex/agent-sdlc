/**
 * Operator spend digest — schema, validation, and store helper (GH-59 layers 1–2).
 * Operator surface (factory status / GUI) lands in a later stack layer.
 */
import { z } from "zod";
import { DAILY_CAP_USD, getSpendBreakdown } from "./budget.ts";

export const SpendDigestTicketSchema = z.object({
  ticketId: z.string().trim().min(1, "ticketId is required"),
  usd: z.number().finite().nonnegative(),
});

export type SpendDigestTicket = z.infer<typeof SpendDigestTicketSchema>;

export const SpendDigestSchema = z.object({
  dayUsd: z.number().finite().nonnegative(),
  topTickets: z.array(SpendDigestTicketSchema),
  /** One-line health hint for operators. */
  hint: z.string().trim().min(1, "hint is required").max(240, "hint is too long"),
});

export type SpendDigest = z.infer<typeof SpendDigestSchema>;

/** How many tickets to include in the digest top list. */
export const SPEND_DIGEST_TOP_TICKETS = 5;

/** Parse and validate a spend digest; throws ZodError on invalid input. */
export function parseSpendDigest(input: unknown): SpendDigest {
  return SpendDigestSchema.parse(input);
}

/** Non-throwing validate; returns success + data or error. */
export function safeParseSpendDigest(input: unknown) {
  return SpendDigestSchema.safeParse(input);
}

/** Type guard for SpendDigest. */
export function isValidSpendDigest(input: unknown): input is SpendDigest {
  return SpendDigestSchema.safeParse(input).success;
}

type SpendBreakdown = Awaited<ReturnType<typeof getSpendBreakdown>>;

/** Compact USD for the one-line hint (2 dp max). */
function hintUsd(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0";
  return `$${n.toFixed(2).replace(/\.?0+$/, "")}`;
}

/**
 * One-line operator health hint from today's Cursor spend vs daily cap.
 * Pure — safe to unit-test without I/O.
 */
export function buildSpendDigestHint(
  dayUsd: number,
  dailyCapUsd: number = DAILY_CAP_USD,
): string {
  const day = Number.isFinite(dayUsd) && dayUsd > 0 ? dayUsd : 0;
  const cap =
    Number.isFinite(dailyCapUsd) && dailyCapUsd > 0 ? dailyCapUsd : DAILY_CAP_USD;
  if (day <= 0) {
    return "No Cursor spend recorded today.";
  }
  const spent = hintUsd(day);
  const limit = hintUsd(cap);
  if (day >= cap) {
    return `Daily Cursor budget at or over cap (${spent} of ${limit}).`;
  }
  if (day >= cap * 0.8) {
    return `Approaching daily Cursor cap (${spent} of ${limit}).`;
  }
  return `Under daily Cursor cap (${spent} of ${limit}).`;
}

/**
 * Map an existing budget breakdown into a validated SpendDigest.
 * Uses today's Cursor spend as dayUsd; ranks tickets by today's Cursor spend.
 */
export function spendBreakdownToDigest(
  spend: SpendBreakdown,
  options?: { dailyCapUsd?: number; topN?: number },
): SpendDigest {
  const topN = options?.topN ?? SPEND_DIGEST_TOP_TICKETS;
  const dayUsd = Math.max(0, spend.cursorDayUsd);
  const topTickets = spend.tickets
    .map((t) => ({
      ticketId: t.ticketId,
      usd: Math.max(0, t.dayCursorUsd),
    }))
    .filter((t) => t.usd > 0)
    .sort((a, b) => b.usd - a.usd)
    .slice(0, Math.max(0, topN));

  return parseSpendDigest({
    dayUsd,
    topTickets,
    hint: buildSpendDigestHint(dayUsd, options?.dailyCapUsd),
  });
}

const EMPTY_DIGEST: SpendDigest = {
  dayUsd: 0,
  topTickets: [],
  hint: "No Cursor spend recorded today.",
};

/**
 * Boot-safe operator export: read workspace budget/spend into SpendDigest.
 * Never throws — missing/corrupt data yields a valid zero digest.
 */
export async function loadSpendDigest(): Promise<SpendDigest> {
  try {
    const spend = await getSpendBreakdown();
    return spendBreakdownToDigest(spend);
  } catch {
    return parseSpendDigest(EMPTY_DIGEST);
  }
}
