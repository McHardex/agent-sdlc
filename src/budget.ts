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

/** Locked product caps. (DAILY temporarily $40 for UC1 life stress — restore to 5 after.) */
export const DAILY_CAP_USD = 40;
export const MONTHLY_CAP_USD = 100;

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

type BudgetFile = {
  day: string;
  daySpendUsd: number;
  month: string;
  monthSpendUsd: number;
};

function today() {
  return new Date().toISOString().slice(0, 10);
}

function thisMonth() {
  return new Date().toISOString().slice(0, 7);
}

function emptyBudget(): BudgetFile {
  return {
    day: today(),
    daySpendUsd: 0,
    month: thisMonth(),
    monthSpendUsd: 0,
  };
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
      /** Legacy single-day field from earlier budget.json shape. */
      spendUsd?: number;
    };

    const sameMonth = parsed.month === thisMonth();
    const sameDay = parsed.day === today();

    return {
      day: today(),
      daySpendUsd: sameDay
        ? (parsed.daySpendUsd ?? parsed.spendUsd ?? 0)
        : 0,
      month: thisMonth(),
      monthSpendUsd: sameMonth ? (parsed.monthSpendUsd ?? 0) : 0,
    };
  } catch {
    return emptyBudget();
  }
}

async function save(data: BudgetFile) {
  const file = await budgetFile();
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(data, null, 2));
}

/** Today's recorded spend in USD (active workspace). */
export async function getTodaySpendUsd() {
  return (await load()).daySpendUsd;
}

/** This UTC month's recorded spend in USD (active workspace). */
export async function getMonthSpendUsd() {
  return (await load()).monthSpendUsd;
}

/** Convert cents → USD (4 decimal places). */
export function centsToUsd(cents: number): number {
  return Number((cents / 100).toFixed(4));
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

/** Add an explicit USD amount to day + month spend. */
export async function recordSpendUsd(amountUsd: number) {
  const add = Math.max(0, Number(amountUsd.toFixed(4)));
  const data = await load();
  data.daySpendUsd = Number((data.daySpendUsd + add).toFixed(4));
  data.monthSpendUsd = Number((data.monthSpendUsd + add).toFixed(4));
  await save(data);
  return {
    addedUsd: add,
    daySpendUsd: data.daySpendUsd,
    monthSpendUsd: data.monthSpendUsd,
  };
}

/**
 * Record spend from Cloud Agents usage (preferred) or token estimate.
 * Skips when nothing measurable is available — no fake flat fee.
 */
export async function recordPrSpend({
  cost,
  usage,
}: {
  cost?: UsageCost;
  usage?: TokenUsage;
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
  const recorded = await recordSpendUsd(resolved.amountUsd);
  return {
    ...recorded,
    source: resolved.source,
    skipped: false as const,
  };
}
