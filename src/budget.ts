import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { getActive, workspaceBudgetPath, dataRoot } from "./workspace.ts";

async function budgetFile(): Promise<string> {
  const { workspaceId } = await getActive();
  return workspaceBudgetPath(workspaceId);
}

/**
 * Last-resort estimate rates when the API returns tokens but no cost yet.
 * Defaults match Composer 2.5 standard list price ($/1M tokens).
 * Prefer billed cents from the usage API whenever present.
 * https://cursor.com/docs/models-and-pricing
 */
export const COST_PER_MILLION_INPUT_USD = Number(
  process.env.COST_PER_MILLION_INPUT_USD ?? 0.5,
);
export const COST_PER_MILLION_CACHE_READ_USD = Number(
  process.env.COST_PER_MILLION_CACHE_READ_USD ?? 0.2,
);
export const COST_PER_MILLION_CACHE_WRITE_USD = Number(
  process.env.COST_PER_MILLION_CACHE_WRITE_USD ?? 0,
);
export const COST_PER_MILLION_OUTPUT_USD = Number(
  process.env.COST_PER_MILLION_OUTPUT_USD ?? 2.5,
);

/**
 * TypeSafe Jev list price — billed on input tokens only; output is free.
 * https://docs.typesafe.ai/models
 */
export const TYPESAFE_COST_PER_MILLION_INPUT_USD = Number(
  process.env.TYPESAFE_COST_PER_MILLION_INPUT_USD ?? 0.042,
);

/** Product caps — override with DAILY_CAP_USD / MONTHLY_CAP_USD for stress waves. */
export const DAILY_CAP_USD = Number(process.env.DAILY_CAP_USD ?? 5);
export const MONTHLY_CAP_USD = Number(process.env.MONTHLY_CAP_USD ?? 100);

export type TokenUsage = {
  totalTokens?: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
};

/** Billed amounts from Cloud Agents usage API (cents). */
export type UsageCost = {
  /** List-price model cost before discounts / included pool. */
  rawCostCents?: number;
  /** What was actually charged (0 for included / grant / BYOK). */
  chargedCents?: number;
};

export type SpendSource = "billed" | "list_price" | "token_estimate";

export type SpendVendor = "cursor" | "typesafe";

type VendorBucket = {
  daySpendUsd: number;
  monthSpendUsd: number;
};

/** Cursor cap bucket plus the split the digest is allowed to show. */
type CursorBucket = VendorBucket & {
  /** Billed cents, list cents, and untagged legacy totals. */
  realDaySpendUsd: number;
  realMonthSpendUsd: number;
  /** Token×rate guesses. Count toward the cap. Never printed as dollars. */
  estimateDaySpendUsd: number;
  estimateMonthSpendUsd: number;
  /** A run finished with no Cursor cents (skipped or estimate-only). */
  dayUnsettled: boolean;
  monthUnsettled: boolean;
};

type TicketSpendRow = {
  /** All Cursor sources, including token estimates (cap attribution). */
  cursorUsd: number;
  typesafeUsd: number;
  dayCursorUsd: number;
  dayTypesafeUsd: number;
  /** Cursor the digest may print (billed, list, or untagged legacy). */
  realCursorUsd: number;
  realDayCursorUsd: number;
  estimateCursorUsd: number;
  estimateDayCursorUsd: number;
  day: string;
  updatedAt: string;
};

type BudgetFile = {
  day: string;
  daySpendUsd: number;
  month: string;
  monthSpendUsd: number;
  byVendor: {
    cursor: CursorBucket;
    typesafe: VendorBucket;
  };
  byTicket: Record<string, TicketSpendRow>;
};

function today() {
  return new Date().toISOString().slice(0, 10);
}

function thisMonth() {
  return new Date().toISOString().slice(0, 7);
}

function emptyVendor(): VendorBucket {
  return { daySpendUsd: 0, monthSpendUsd: 0 };
}

function emptyCursor(): CursorBucket {
  return {
    daySpendUsd: 0,
    monthSpendUsd: 0,
    realDaySpendUsd: 0,
    realMonthSpendUsd: 0,
    estimateDaySpendUsd: 0,
    estimateMonthSpendUsd: 0,
    dayUnsettled: false,
    monthUnsettled: false,
  };
}

function usd(n: number): number {
  return Number(n.toFixed(6));
}

function emptyBudget(): BudgetFile {
  return {
    day: today(),
    daySpendUsd: 0,
    month: thisMonth(),
    monthSpendUsd: 0,
    byVendor: { cursor: emptyCursor(), typesafe: emptyVendor() },
    byTicket: {},
  };
}

function normalizeBudget(
  parsed: Partial<BudgetFile> & { spendUsd?: number },
): BudgetFile {
  const sameMonth = parsed.month === thisMonth();
  const sameDay = parsed.day === today();

  const daySpendUsd = sameDay
    ? (parsed.daySpendUsd ?? parsed.spendUsd ?? 0)
    : 0;
  const monthSpendUsd = sameMonth ? (parsed.monthSpendUsd ?? 0) : 0;

  const cursorDay = sameDay
    ? (parsed.byVendor?.cursor?.daySpendUsd ?? daySpendUsd)
    : 0;
  const cursorMonth = sameMonth
    ? (parsed.byVendor?.cursor?.monthSpendUsd ?? monthSpendUsd)
    : 0;
  const typesafeDay = sameDay
    ? (parsed.byVendor?.typesafe?.daySpendUsd ?? 0)
    : 0;
  const typesafeMonth = sameMonth
    ? (parsed.byVendor?.typesafe?.monthSpendUsd ?? 0)
    : 0;

  const cursorParsed = parsed.byVendor?.cursor;
  // Missing real fields mean an older ledger: the only stored total is shown
  // as-is. Do not invent a source tag, and do not zero it.
  const cursor: CursorBucket = {
    daySpendUsd: cursorDay,
    monthSpendUsd: cursorMonth,
    realDaySpendUsd: sameDay
      ? (cursorParsed?.realDaySpendUsd ?? cursorDay)
      : 0,
    realMonthSpendUsd: sameMonth
      ? (cursorParsed?.realMonthSpendUsd ?? cursorMonth)
      : 0,
    estimateDaySpendUsd: sameDay
      ? (cursorParsed?.estimateDaySpendUsd ?? 0)
      : 0,
    estimateMonthSpendUsd: sameMonth
      ? (cursorParsed?.estimateMonthSpendUsd ?? 0)
      : 0,
    dayUnsettled: sameDay ? Boolean(cursorParsed?.dayUnsettled) : false,
    monthUnsettled: sameMonth
      ? Boolean(cursorParsed?.monthUnsettled)
      : false,
  };

  const byTicket: Record<string, TicketSpendRow> = {};
  if (sameMonth && parsed.byTicket) {
    for (const [id, row] of Object.entries(parsed.byTicket)) {
      const dayMatch = row.day === today();
      const cursorUsd = row.cursorUsd ?? 0;
      const dayCursorUsd = dayMatch ? (row.dayCursorUsd ?? 0) : 0;
      byTicket[id] = {
        cursorUsd,
        typesafeUsd: row.typesafeUsd ?? 0,
        dayCursorUsd,
        dayTypesafeUsd: dayMatch ? (row.dayTypesafeUsd ?? 0) : 0,
        realCursorUsd: row.realCursorUsd ?? cursorUsd,
        realDayCursorUsd: dayMatch
          ? (row.realDayCursorUsd ?? dayCursorUsd)
          : 0,
        estimateCursorUsd: row.estimateCursorUsd ?? 0,
        estimateDayCursorUsd: dayMatch
          ? (row.estimateDayCursorUsd ?? 0)
          : 0,
        day: today(),
        updatedAt: row.updatedAt ?? new Date().toISOString(),
      };
    }
  }

  // Keep ledger precision as stored (≤6 dp) — do not round vendors to 4 dp
  // or tiny TypeSafe/Jev spend collapses to 0 in digests.
  const data: BudgetFile = {
    day: today(),
    daySpendUsd: cursorDay + typesafeDay,
    month: thisMonth(),
    monthSpendUsd: cursorMonth + typesafeMonth,
    byVendor: {
      cursor,
      typesafe: {
        daySpendUsd: typesafeDay,
        monthSpendUsd: typesafeMonth,
      },
    },
    byTicket,
  };
  return data;
}

async function migrateLegacyBudgetOnce(target: string) {
  try {
    await readFile(target);
    return;
  } catch {
    // fall through
  }
  try {
    const raw = await readFile(path.join(dataRoot(), "budget.json"), "utf8");
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, raw);
  } catch {
    // no legacy
  }
}

async function load(): Promise<BudgetFile> {
  const file = await budgetFile();
  await migrateLegacyBudgetOnce(file);
  try {
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as Partial<BudgetFile> & {
      spendUsd?: number;
    };
    return normalizeBudget(parsed);
  } catch {
    return emptyBudget();
  }
}

async function save(data: BudgetFile) {
  const file = await budgetFile();
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(data, null, 2));
}

/** Today's recorded spend in USD (active workspace) — all vendors. */
export async function getTodaySpendUsd() {
  return (await load()).daySpendUsd;
}

/** This UTC month's recorded spend in USD (active workspace) — all vendors. */
export async function getMonthSpendUsd() {
  return (await load()).monthSpendUsd;
}

/**
 * Human-facing spend breakdown (Cursor coding + TypeSafe Jev judgments).
 * Cursor dollar fields are billed / list / untagged legacy only.
 * Token estimates stay on `cursorEstimate*` and inside `daySpendUsd` (the cap).
 */
export async function getSpendBreakdown(): Promise<{
  daySpendUsd: number;
  monthSpendUsd: number;
  cursorDayUsd: number;
  cursorMonthUsd: number;
  cursorEstimateDayUsd: number;
  cursorEstimateMonthUsd: number;
  cursorDayUnsettled: boolean;
  cursorMonthUnsettled: boolean;
  typesafeDayUsd: number;
  typesafeMonthUsd: number;
  /** Tickets with any spend this month, highest display total first. */
  tickets: Array<{
    ticketId: string;
    /** Real Cursor only — token estimates are omitted. */
    cursorUsd: number;
    typesafeUsd: number;
    dayCursorUsd: number;
    dayTypesafeUsd: number;
  }>;
}> {
  const data = await load();
  const cursor = data.byVendor.cursor;
  const tickets = Object.entries(data.byTicket)
    .map(([ticketId, row]) => ({
      ticketId,
      cursorUsd: row.realCursorUsd,
      typesafeUsd: row.typesafeUsd,
      dayCursorUsd: row.realDayCursorUsd,
      dayTypesafeUsd: row.dayTypesafeUsd,
    }))
    .sort(
      (a, b) =>
        b.cursorUsd + b.typesafeUsd - (a.cursorUsd + a.typesafeUsd),
    );
  return {
    daySpendUsd: data.daySpendUsd,
    monthSpendUsd: data.monthSpendUsd,
    cursorDayUsd: cursor.realDaySpendUsd,
    cursorMonthUsd: cursor.realMonthSpendUsd,
    cursorEstimateDayUsd: cursor.estimateDaySpendUsd,
    cursorEstimateMonthUsd: cursor.estimateMonthSpendUsd,
    cursorDayUnsettled: cursor.dayUnsettled,
    cursorMonthUnsettled: cursor.monthUnsettled,
    typesafeDayUsd: data.byVendor.typesafe.daySpendUsd,
    typesafeMonthUsd: data.byVendor.typesafe.monthSpendUsd,
    tickets,
  };
}

export async function getTicketSpend(ticketId: string): Promise<{
  cursorUsd: number;
  typesafeUsd: number;
  dayCursorUsd: number;
  dayTypesafeUsd: number;
} | null> {
  const row = (await load()).byTicket[ticketId];
  if (!row) return null;
  return {
    cursorUsd: row.realCursorUsd,
    typesafeUsd: row.typesafeUsd,
    dayCursorUsd: row.realDayCursorUsd,
    dayTypesafeUsd: row.dayTypesafeUsd,
  };
}

/** Convert cents → USD (4 decimal places). */
export function centsToUsd(cents: number): number {
  return Number((cents / 100).toFixed(4));
}

/** TypeSafe Jev USD from billable input tokens. */
export function estimateTypesafeUsd(inputTokens: number): number {
  if (inputTokens <= 0) return 0;
  return Number(
    ((inputTokens / 1_000_000) * TYPESAFE_COST_PER_MILLION_INPUT_USD).toFixed(
      6,
    ),
  );
}

/**
 * Estimate USD from token counts using list rates.
 * Only used when the usage API has not returned cost yet.
 */
export function estimateUsdFromTokens(usage: TokenUsage): number | null {
  const input = usage.inputTokens ?? 0;
  const output = usage.outputTokens ?? 0;
  const cacheRead = usage.cacheReadTokens ?? 0;
  const cacheWrite = usage.cacheWriteTokens ?? 0;
  if (input + output + cacheRead + cacheWrite <= 0) {
    const total = usage.totalTokens ?? 0;
    if (total <= 0) return null;
    const half = total / 2;
    const usd =
      (half / 1_000_000) * COST_PER_MILLION_INPUT_USD +
      (half / 1_000_000) * COST_PER_MILLION_OUTPUT_USD;
    return Number(usd.toFixed(4));
  }
  const usd =
    (input / 1_000_000) * COST_PER_MILLION_INPUT_USD +
    (output / 1_000_000) * COST_PER_MILLION_OUTPUT_USD +
    (cacheRead / 1_000_000) * COST_PER_MILLION_CACHE_READ_USD +
    (cacheWrite / 1_000_000) * COST_PER_MILLION_CACHE_WRITE_USD;
  return Number(usd.toFixed(4));
}

/**
 * Resolve a real-ish USD amount for budget accounting.
 * Order: billed charged → list rawCost → token×rate estimate.
 */
export function resolveSpendUsd({
  cost,
  usage,
}: {
  cost?: UsageCost;
  usage?: TokenUsage;
}): { amountUsd: number; source: SpendSource } | null {
  const charged = cost?.chargedCents ?? 0;
  if (charged > 0) {
    return { amountUsd: centsToUsd(charged), source: "billed" };
  }
  const raw = cost?.rawCostCents ?? 0;
  if (raw > 0) {
    return { amountUsd: centsToUsd(raw), source: "list_price" };
  }
  if (usage) {
    const estimated = estimateUsdFromTokens(usage);
    if (estimated !== null && estimated > 0) {
      return { amountUsd: estimated, source: "token_estimate" };
    }
  }
  return null;
}

function emptyTicket(): TicketSpendRow {
  return {
    cursorUsd: 0,
    typesafeUsd: 0,
    dayCursorUsd: 0,
    dayTypesafeUsd: 0,
    realCursorUsd: 0,
    realDayCursorUsd: 0,
    estimateCursorUsd: 0,
    estimateDayCursorUsd: 0,
    day: today(),
    updatedAt: new Date().toISOString(),
  };
}

function recomputeTotals(data: BudgetFile) {
  data.daySpendUsd = usd(
    data.byVendor.cursor.daySpendUsd + data.byVendor.typesafe.daySpendUsd,
  );
  data.monthSpendUsd = usd(
    data.byVendor.cursor.monthSpendUsd + data.byVendor.typesafe.monthSpendUsd,
  );
}

/** Add spend for a vendor (and optional ticket). Updates day/month totals. */
export async function recordVendorSpend({
  vendor,
  amountUsd,
  ticketId,
  source,
}: {
  vendor: SpendVendor;
  amountUsd: number;
  ticketId?: string;
  /**
   * Cursor only. `token_estimate` counts toward the cap and is hidden
   * from the digest. Omitted / billed / list_price are real dollars.
   */
  source?: SpendSource;
}) {
  const add = Math.max(0, usd(amountUsd));
  if (add <= 0) {
    const data = await load();
    return {
      addedUsd: 0,
      daySpendUsd: data.daySpendUsd,
      monthSpendUsd: data.monthSpendUsd,
      vendor,
    };
  }

  const data = await load();
  const estimate = vendor === "cursor" && source === "token_estimate";
  const bucket = data.byVendor[vendor];
  bucket.daySpendUsd = usd(bucket.daySpendUsd + add);
  bucket.monthSpendUsd = usd(bucket.monthSpendUsd + add);
  if (vendor === "cursor") {
    const cursor = data.byVendor.cursor;
    if (estimate) {
      cursor.estimateDaySpendUsd = usd(cursor.estimateDaySpendUsd + add);
      cursor.estimateMonthSpendUsd = usd(cursor.estimateMonthSpendUsd + add);
      cursor.dayUnsettled = true;
      cursor.monthUnsettled = true;
    } else {
      cursor.realDaySpendUsd = usd(cursor.realDaySpendUsd + add);
      cursor.realMonthSpendUsd = usd(cursor.realMonthSpendUsd + add);
    }
  }
  recomputeTotals(data);

  if (ticketId) {
    const prev = data.byTicket[ticketId] ?? emptyTicket();
    if (vendor === "cursor") {
      prev.cursorUsd = usd(prev.cursorUsd + add);
      prev.dayCursorUsd = usd(prev.dayCursorUsd + add);
      if (estimate) {
        prev.estimateCursorUsd = usd(prev.estimateCursorUsd + add);
        prev.estimateDayCursorUsd = usd(prev.estimateDayCursorUsd + add);
      } else {
        prev.realCursorUsd = usd(prev.realCursorUsd + add);
        prev.realDayCursorUsd = usd(prev.realDayCursorUsd + add);
      }
    } else {
      prev.typesafeUsd = usd(prev.typesafeUsd + add);
      prev.dayTypesafeUsd = usd(prev.dayTypesafeUsd + add);
    }
    prev.day = today();
    prev.updatedAt = new Date().toISOString();
    data.byTicket[ticketId] = prev;
  }

  await save(data);
  return {
    addedUsd: add,
    daySpendUsd: data.daySpendUsd,
    monthSpendUsd: data.monthSpendUsd,
    vendor,
  };
}

/** @deprecated Prefer recordVendorSpend — treats amount as Cursor. */
export async function recordSpendUsd(amountUsd: number) {
  const recorded = await recordVendorSpend({
    vendor: "cursor",
    amountUsd,
  });
  return {
    addedUsd: recorded.addedUsd,
    daySpendUsd: recorded.daySpendUsd,
    monthSpendUsd: recorded.monthSpendUsd,
  };
}

/**
 * Record spend from Cloud Agents usage (preferred) or token estimate.
 * Skips when nothing measurable is available — no fake flat fee.
 * A skip still marks Cursor unsettled so the digest does not print $0.
 * Token estimates update the cap only; the digest shows billed or list cents.
 */
export async function recordPrSpend({
  cost,
  usage,
  ticketId,
}: {
  cost?: UsageCost;
  usage?: TokenUsage;
  ticketId?: string;
} = {}) {
  const resolved = resolveSpendUsd({ cost, usage });
  if (!resolved) {
    const data = await load();
    data.byVendor.cursor.dayUnsettled = true;
    data.byVendor.cursor.monthUnsettled = true;
    await save(data);
    return {
      addedUsd: 0,
      daySpendUsd: data.daySpendUsd,
      monthSpendUsd: data.monthSpendUsd,
      source: null as SpendSource | null,
      skipped: true as const,
    };
  }
  const recorded = await recordVendorSpend({
    vendor: "cursor",
    amountUsd: resolved.amountUsd,
    source: resolved.source,
    ...(ticketId ? { ticketId } : {}),
  });
  return {
    addedUsd: recorded.addedUsd,
    daySpendUsd: recorded.daySpendUsd,
    monthSpendUsd: recorded.monthSpendUsd,
    source: resolved.source,
    skipped: false as const,
  };
}

/** Record TypeSafe Jev spend from response usage.input_tokens. */
export async function recordTypesafeSpend({
  inputTokens,
  ticketId,
}: {
  inputTokens: number;
  ticketId?: string;
}) {
  const amountUsd = estimateTypesafeUsd(inputTokens);
  if (amountUsd <= 0) {
    const data = await load();
    return {
      addedUsd: 0,
      daySpendUsd: data.daySpendUsd,
      monthSpendUsd: data.monthSpendUsd,
      skipped: true as const,
    };
  }
  const recorded = await recordVendorSpend({
    vendor: "typesafe",
    amountUsd,
    ...(ticketId ? { ticketId } : {}),
  });
  return {
    ...recorded,
    skipped: false as const,
  };
}
