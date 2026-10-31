import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const filePath = path.join(process.cwd(), ".data", "budget.json");

/**
 * Fallback when the coder does not report token usage.
 * Prefer token rates below once Cloud Agents usage is available.
 */
export const COST_PER_PR_USD = Number(process.env.COST_PER_PR_USD ?? 0.1);

/**
 * Rough Cloud Agents estimate — Composer 2.5 standard list rates
 * ($0.50 / $2.50 per 1M). Override when you know the model you run.
 * https://cursor.com/docs/models-and-pricing
 */
export const COST_PER_MILLION_INPUT_USD = Number(
  process.env.COST_PER_MILLION_INPUT_USD ?? 0.5,
);
export const COST_PER_MILLION_OUTPUT_USD = Number(
  process.env.COST_PER_MILLION_OUTPUT_USD ?? 2.5,
);

/** Locked product caps. */
export const DAILY_CAP_USD = 5;
export const MONTHLY_CAP_USD = 100;

export type TokenUsage = {
  totalTokens?: number;
  inputTokens?: number;
  outputTokens?: number;
};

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

async function load(): Promise<BudgetFile> {
  try {
    const raw = await readFile(filePath, "utf8");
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
      // Keep month total across day rollovers within the same UTC month.
      monthSpendUsd: sameMonth ? (parsed.monthSpendUsd ?? 0) : 0,
    };
  } catch {
    return emptyBudget();
  }
}

async function save(data: BudgetFile) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(data, null, 2));
}

/** Today's recorded spend in USD. */
export async function getTodaySpendUsd() {
  return (await load()).daySpendUsd;
}

/** This UTC month's recorded spend in USD. */
export async function getMonthSpendUsd() {
  return (await load()).monthSpendUsd;
}

/**
 * Estimate USD from token counts.
 * If only totalTokens is known, treat them as a 50/50 input/output blend.
 */
export function estimateUsdFromTokens(usage: TokenUsage): number | null {
  const input = usage.inputTokens ?? 0;
  const output = usage.outputTokens ?? 0;
  if (input > 0 || output > 0) {
    const usd =
      (input / 1_000_000) * COST_PER_MILLION_INPUT_USD +
      (output / 1_000_000) * COST_PER_MILLION_OUTPUT_USD;
    return Number(usd.toFixed(4));
  }
  const total = usage.totalTokens ?? 0;
  if (total <= 0) return null;
  const half = total / 2;
  const usd =
    (half / 1_000_000) * COST_PER_MILLION_INPUT_USD +
    (half / 1_000_000) * COST_PER_MILLION_OUTPUT_USD;
  return Number(usd.toFixed(4));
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
 * Prefer token-based estimate; fall back to flat COST_PER_PR_USD.
 * Call after a DoD-passing pr_opened.
 */
export async function recordPrSpend(usage?: TokenUsage) {
  const fromTokens = usage ? estimateUsdFromTokens(usage) : null;
  const amount =
    fromTokens !== null && fromTokens > 0 ? fromTokens : COST_PER_PR_USD;
  return recordSpendUsd(amount);
}
