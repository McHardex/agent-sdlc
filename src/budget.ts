import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const filePath = path.join(process.cwd(), ".data", "budget.json");

/**
 * Placeholder unit cost per successful PR until real Cloud Agent / E2B pricing is known.
 */
export const COST_PER_PR_USD = 0.1;

/** Locked product caps. */
export const DAILY_CAP_USD = 5;
export const MONTHLY_CAP_USD = 100;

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

/** Call only after a DoD-passing pr_opened. Updates day + month totals. */
export async function recordPrSpend() {
  const data = await load();
  data.daySpendUsd = Number((data.daySpendUsd + COST_PER_PR_USD).toFixed(2));
  data.monthSpendUsd = Number(
    (data.monthSpendUsd + COST_PER_PR_USD).toFixed(2),
  );
  await save(data);
  return {
    daySpendUsd: data.daySpendUsd,
    monthSpendUsd: data.monthSpendUsd,
  };
}
