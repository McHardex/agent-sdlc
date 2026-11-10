import { readFile, rename } from "node:fs/promises";
import path from "node:path";
import { getActive, workspaceBudgetPath, dataRoot } from "./workspace.ts";
import { isENOENT } from "./fsErrors.ts";
import { migrateLegacyFileOnce, writeJsonAtomic } from "./jsonFile.ts";
import { log } from "./log.ts";

/** Spend guards treat ledger as over cap when the file cannot be trusted. */
const FAIL_CLOSED_SPEND_USD = 1_000_000;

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
 * Fallback when Cloud Agents usage returns 0 tokens and 0 cents for a run.
 * Default from 2026-11-09 top-ups: ~$17 over ~85 agent minutes.
 */
export const CLOUD_AGENT_COST_PER_MINUTE_USD = Number(
  process.env.CLOUD_AGENT_COST_PER_MINUTE_USD ?? 0.2,
);

/**
 * Judge (TypeSafe) list price — billed on input tokens only; output is free.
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

export type SpendSource =
  | "billed"
  | "list_price"
  | "token_estimate"
  | "minutes_estimate";

export type SpendVendor = "cursor" | "typesafe";

type VendorBucket = {
  daySpendUsd: number;
  monthSpendUsd: number;
};

type TicketSpendRow = {
  cursorUsd: number;
  typesafeUsd: number;
  dayCursorUsd: number;
  dayTypesafeUsd: number;
  day: string;
  updatedAt: string;
};

type BudgetFile = {
  day: string;
  daySpendUsd: number;
  month: string;
  monthSpendUsd: number;
  byVendor: {
    cursor: VendorBucket;
    typesafe: VendorBucket;
  };
  byTicket: Record<string, TicketSpendRow>;
  /** Operator waived the daily cap (Telegram / desk) until this ISO time. */
  dailyWaivedUntil?: string;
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

function emptyBudget(): BudgetFile {
  return {
    day: today(),
    daySpendUsd: 0,
    month: thisMonth(),
    monthSpendUsd: 0,
    byVendor: { cursor: emptyVendor(), typesafe: emptyVendor() },
    byTicket: {},
  };
}

function failClosedBudget(): BudgetFile {
  const data = emptyBudget();
  data.daySpendUsd = FAIL_CLOSED_SPEND_USD;
  data.monthSpendUsd = FAIL_CLOSED_SPEND_USD;
  data.byVendor.cursor.daySpendUsd = FAIL_CLOSED_SPEND_USD;
  data.byVendor.cursor.monthSpendUsd = FAIL_CLOSED_SPEND_USD;
  data.byVendor.typesafe.daySpendUsd = FAIL_CLOSED_SPEND_USD;
  data.byVendor.typesafe.monthSpendUsd = FAIL_CLOSED_SPEND_USD;
  return data;
}

async function quarantineCorruptBudget(file: string): Promise<void> {
  const dest = `${file}.corrupt.${Date.now()}`;
  try {
    await rename(file, dest);
    log.error("budget", "Quarantined corrupt budget file", {
      from: file,
      to: dest,
    });
  } catch (err) {
    log.error("budget", "Could not quarantine corrupt budget file", {
      file,
      error: err instanceof Error ? err.message : String(err),
    });
  }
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

  const byTicket: Record<string, TicketSpendRow> = {};
  if (sameMonth && parsed.byTicket) {
    for (const [id, row] of Object.entries(parsed.byTicket)) {
      const dayMatch = row.day === today();
      byTicket[id] = {
        cursorUsd: row.cursorUsd ?? 0,
        typesafeUsd: row.typesafeUsd ?? 0,
        dayCursorUsd: dayMatch ? (row.dayCursorUsd ?? 0) : 0,
        dayTypesafeUsd: dayMatch ? (row.dayTypesafeUsd ?? 0) : 0,
        day: today(),
        updatedAt: row.updatedAt ?? new Date().toISOString(),
      };
    }
  }

  // Keep ledger precision as stored (≤6 dp) — do not round vendors to 4 dp
  // or tiny TypeSafe/Judge spend collapses to 0 in digests.
  let dailyWaivedUntil = parsed.dailyWaivedUntil?.trim();
  if (dailyWaivedUntil) {
    const until = Date.parse(dailyWaivedUntil);
    if (!Number.isFinite(until) || until <= Date.now()) {
      dailyWaivedUntil = undefined;
    }
  } else {
    dailyWaivedUntil = undefined;
  }

  const data: BudgetFile = {
    day: today(),
    daySpendUsd: cursorDay + typesafeDay,
    month: thisMonth(),
    monthSpendUsd: cursorMonth + typesafeMonth,
    byVendor: {
      cursor: {
        daySpendUsd: cursorDay,
        monthSpendUsd: cursorMonth,
      },
      typesafe: {
        daySpendUsd: typesafeDay,
        monthSpendUsd: typesafeMonth,
      },
    },
    byTicket,
    ...(dailyWaivedUntil ? { dailyWaivedUntil } : {}),
  };
  return data;
}

/** Copy flat `.data/budget.json` into a workspace once (hermetic tests cover this). */
export async function migrateLegacyBudgetOnce(target: string) {
  await migrateLegacyFileOnce(path.join(dataRoot(), "budget.json"), target);
}

async function load(): Promise<BudgetFile> {
  const file = await budgetFile();
  await migrateLegacyBudgetOnce(file);
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (err) {
    if (isENOENT(err)) return emptyBudget();
    log.error("budget", "Cannot read budget file — failing closed", {
      file,
      error: err instanceof Error ? err.message : String(err),
    });
    return failClosedBudget();
  }
  try {
    const parsed = JSON.parse(raw) as Partial<BudgetFile> & {
      spendUsd?: number;
    };
    return normalizeBudget(parsed);
  } catch (err) {
    log.error(
      "budget",
      "Corrupt budget JSON — failing closed (will not reset spend guards to zero)",
      {
        file,
        error: err instanceof Error ? err.message : String(err),
      },
    );
    await quarantineCorruptBudget(file);
    return failClosedBudget();
  }
}

async function save(data: BudgetFile) {
  await writeJsonAtomic(await budgetFile(), data);
}

/** Today's recorded spend in USD (active workspace) — all vendors. */
export async function getTodaySpendUsd() {
  return (await load()).daySpendUsd;
}

/** True when the operator waived the daily cap (still within `dailyWaivedUntil`). */
export async function isDailyBudgetWaived(): Promise<boolean> {
  const until = (await load()).dailyWaivedUntil;
  if (!until) return false;
  const t = Date.parse(until);
  return Number.isFinite(t) && t > Date.now();
}

/**
 * Operator override from Telegram / desk — allows one more coding wave today.
 * Default: until end of UTC day.
 */
export async function waiveDailyBudget(hours?: number): Promise<string> {
  const data = await load();
  const until =
    hours != null && hours > 0
      ? new Date(Date.now() + hours * 60 * 60_000)
      : new Date(`${today()}T23:59:59.999Z`);
  data.dailyWaivedUntil = until.toISOString();
  await save(data);
  log.info("budget", "Daily cap waived by operator", {
    until: data.dailyWaivedUntil,
  });
  return data.dailyWaivedUntil;
}

/** This UTC month's recorded spend in USD (active workspace) — all vendors. */
export async function getMonthSpendUsd() {
  return (await load()).monthSpendUsd;
}

/**
 * Human-facing spend breakdown (Cursor coding + Judge judgments).
 */
export async function getSpendBreakdown(): Promise<{
  daySpendUsd: number;
  monthSpendUsd: number;
  cursorDayUsd: number;
  cursorMonthUsd: number;
  typesafeDayUsd: number;
  typesafeMonthUsd: number;
  /** Tickets with any spend this month, highest total first. */
  tickets: Array<{
    ticketId: string;
    cursorUsd: number;
    typesafeUsd: number;
    dayCursorUsd: number;
    dayTypesafeUsd: number;
  }>;
}> {
  const data = await load();
  const tickets = Object.entries(data.byTicket)
    .map(([ticketId, row]) => ({
      ticketId,
      cursorUsd: row.cursorUsd,
      typesafeUsd: row.typesafeUsd,
      dayCursorUsd: row.dayCursorUsd,
      dayTypesafeUsd: row.dayTypesafeUsd,
    }))
    .sort(
      (a, b) =>
        b.cursorUsd + b.typesafeUsd - (a.cursorUsd + a.typesafeUsd),
    );
  return {
    daySpendUsd: data.daySpendUsd,
    monthSpendUsd: data.monthSpendUsd,
    cursorDayUsd: data.byVendor.cursor.daySpendUsd,
    cursorMonthUsd: data.byVendor.cursor.monthSpendUsd,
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
    cursorUsd: row.cursorUsd,
    typesafeUsd: row.typesafeUsd,
    dayCursorUsd: row.dayCursorUsd,
    dayTypesafeUsd: row.dayTypesafeUsd,
  };
}

/** Convert cents → USD (4 decimal places). */
export function centsToUsd(cents: number): number {
  return Number((cents / 100).toFixed(4));
}

/** Judge USD from billable input tokens. */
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
  durationMs,
}: {
  cost?: UsageCost;
  usage?: TokenUsage;
  /** Run wall time — last resort when Cursor reports no tokens or cents. */
  durationMs?: number;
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
  if (durationMs && durationMs > 0 && CLOUD_AGENT_COST_PER_MINUTE_USD > 0) {
    return {
      amountUsd: Number(
        ((durationMs / 60_000) * CLOUD_AGENT_COST_PER_MINUTE_USD).toFixed(4),
      ),
      source: "minutes_estimate",
    };
  }
  return null;
}

/** Add spend for a vendor (and optional ticket). Updates day/month totals. */
export async function recordVendorSpend({
  vendor,
  amountUsd,
  ticketId,
  at,
}: {
  vendor: SpendVendor;
  amountUsd: number;
  ticketId?: string;
  /** When the spend happened (ISO). Other months are skipped; other days skip the day bucket. */
  at?: string;
}) {
  const add = Math.max(0, Number(amountUsd.toFixed(6)));
  const atIso = at ?? new Date().toISOString();
  const inMonth = atIso.slice(0, 7) === thisMonth();
  const inDay = atIso.slice(0, 10) === today();
  if (add <= 0 || !inMonth) {
    const data = await load();
    return {
      addedUsd: 0,
      daySpendUsd: data.daySpendUsd,
      monthSpendUsd: data.monthSpendUsd,
      vendor,
    };
  }

  const data = await load();
  const bucket = data.byVendor[vendor];
  const dayAdd = inDay ? add : 0;
  bucket.daySpendUsd = Number((bucket.daySpendUsd + dayAdd).toFixed(6));
  bucket.monthSpendUsd = Number((bucket.monthSpendUsd + add).toFixed(6));
  data.daySpendUsd = Number(
    (
      data.byVendor.cursor.daySpendUsd + data.byVendor.typesafe.daySpendUsd
    ).toFixed(6),
  );
  data.monthSpendUsd = Number(
    (
      data.byVendor.cursor.monthSpendUsd +
      data.byVendor.typesafe.monthSpendUsd
    ).toFixed(6),
  );

  if (ticketId) {
    const prev = data.byTicket[ticketId] ?? {
      cursorUsd: 0,
      typesafeUsd: 0,
      dayCursorUsd: 0,
      dayTypesafeUsd: 0,
      day: today(),
      updatedAt: new Date().toISOString(),
    };
    if (vendor === "cursor") {
      prev.cursorUsd = Number((prev.cursorUsd + add).toFixed(6));
      prev.dayCursorUsd = Number((prev.dayCursorUsd + dayAdd).toFixed(6));
    } else {
      prev.typesafeUsd = Number((prev.typesafeUsd + add).toFixed(6));
      prev.dayTypesafeUsd = Number((prev.dayTypesafeUsd + dayAdd).toFixed(6));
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

/** Record Judge spend from response usage.input_tokens. */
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
