import {
  getTodaySpendUsd,
  getMonthSpendUsd,
  recordPrSpend,
  estimateUsdFromTokens,
  COST_PER_PR_USD,
  COST_PER_MILLION_INPUT_USD,
  COST_PER_MILLION_OUTPUT_USD,
} from "./budget.ts";

const beforeDay = await getTodaySpendUsd();
const beforeMonth = await getMonthSpendUsd();
const afterFlat = await recordPrSpend();
const afterTokens = await recordPrSpend({
  inputTokens: 1_000_000,
  outputTokens: 200_000,
});
const estimate = estimateUsdFromTokens({
  inputTokens: 1_000_000,
  outputTokens: 200_000,
});

console.log({
  beforeDay,
  beforeMonth,
  afterFlat,
  afterTokens,
  estimate,
  COST_PER_PR_USD,
  COST_PER_MILLION_INPUT_USD,
  COST_PER_MILLION_OUTPUT_USD,
});

const ok =
  afterFlat.addedUsd === COST_PER_PR_USD &&
  estimate ===
    Number(
      (COST_PER_MILLION_INPUT_USD + 0.2 * COST_PER_MILLION_OUTPUT_USD).toFixed(
        4,
      ),
    ) &&
  afterTokens.addedUsd === estimate;

if (!ok) {
  console.error("FAIL");
  process.exit(1);
}
console.log("PASS");
