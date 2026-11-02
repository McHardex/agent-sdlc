/**
 * Operator spend digest — schema, validation, and boot-safe store helper (GH-59).
 */
import { z } from "zod";
import { DAILY_CAP_USD, getSpendBreakdown } from "./budget.ts";
import { formatUsdAmount } from "./humanBrief.ts";
import { esc, section } from "./telegramFormat.ts";

/** Operator-facing digest title (exact product string). */
export const SPEND_TODAY_TITLE = "Spend today";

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

/** How many tickets the digest surfaces (highest Cursor day spend first). */
export const SPEND_DIGEST_TOP_TICKETS = 5;

const EMPTY_DIGEST: SpendDigest = {
  dayUsd: 0,
  topTickets: [],
  hint: "No spend recorded today.",
};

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

/** One-line health hint from today's Cursor spend vs the daily cap. */
export function spendDigestHint(
  dayUsd: number,
  dailyCapUsd: number = DAILY_CAP_USD,
): string {
  const spend = Number.isFinite(dayUsd) && dayUsd > 0 ? dayUsd : 0;
  const cap =
    Number.isFinite(dailyCapUsd) && dailyCapUsd > 0 ? dailyCapUsd : 0;

  if (spend <= 0) return "No spend recorded today.";
  if (cap <= 0) return "Cursor spend recorded today.";
  if (spend >= cap) return "Daily cap reached.";
  if (spend >= cap * 0.8) return "Approaching daily cap.";
  return "Under daily cap.";
}

/**
 * Map an existing spend breakdown into a validated SpendDigest.
 * Pure — safe for unit tests without touching `.data`.
 */
export function spendBreakdownToDigest(spend: {
  cursorDayUsd: number;
  tickets: Array<{
    ticketId: string;
    dayCursorUsd: number;
  }>;
}): SpendDigest {
  const dayUsd =
    Number.isFinite(spend.cursorDayUsd) && spend.cursorDayUsd > 0
      ? spend.cursorDayUsd
      : 0;

  const topTickets = spend.tickets
    .map((t) => ({
      ticketId: t.ticketId,
      usd:
        Number.isFinite(t.dayCursorUsd) && t.dayCursorUsd > 0
          ? t.dayCursorUsd
          : 0,
    }))
    .filter((t) => t.usd > 0 && t.ticketId.trim().length > 0)
    .sort((a, b) => b.usd - a.usd)
    .slice(0, SPEND_DIGEST_TOP_TICKETS);

  return parseSpendDigest({
    dayUsd,
    topTickets,
    hint: spendDigestHint(dayUsd),
  });
}

/**
 * Boot-safe operator export: read current budget/spend (`.data` / in-memory
 * workspace ledger) and return a validated SpendDigest.
 * Never throws — missing or corrupt ledger yields an empty valid digest.
 */
export async function getSpendDigest(): Promise<SpendDigest> {
  try {
    const spend = await getSpendBreakdown();
    return spendBreakdownToDigest(spend);
  } catch {
    return EMPTY_DIGEST;
  }
}

/** One short plain-text line summarizing a validated digest. */
export function formatSpendTodayLine(digest: SpendDigest): string {
  const parts: string[] = [formatUsdAmount(digest.dayUsd)];
  if (digest.topTickets.length > 0) {
    parts.push(
      `Top: ${digest.topTickets.map((t) => t.ticketId).join(", ")}`,
    );
  }
  parts.push(digest.hint);
  return parts.join(" · ");
}

/** Telegram HTML block: title + one digest line from the live ledger. */
export async function formatSpendTodaySection(): Promise<string> {
  const digest = await getSpendDigest();
  return `${section(SPEND_TODAY_TITLE)}\n${esc(formatSpendTodayLine(digest))}`;
}
