import {
  getTodaySpendUsd,
  getMonthSpendUsd,
  recordPrSpend,
  resolveSpendUsd,
  estimateUsdFromTokens,
  COST_PER_MILLION_INPUT_USD,
  COST_PER_MILLION_OUTPUT_USD,
  COST_PER_MILLION_CACHE_READ_USD,
} from "./budget.ts";

const beforeDay = await getTodaySpendUsd();
const beforeMonth = await getMonthSpendUsd();

const skipped = await recordPrSpend();
const billed = await recordPrSpend({
  cost: { chargedCents: 25, rawCostCents: 40 },
});
const listPrice = await recordPrSpend({
  cost: { chargedCents: 0, rawCostCents: 18 },
});
const estimated = resolveSpendUsd({
  usage: {
    inputTokens: 1_000_000,
    outputTokens: 200_000,
    cacheReadTokens: 500_000,
  },
});
const afterEstimate = await recordPrSpend({
  usage: {
    inputTokens: 1_000_000,
    outputTokens: 200_000,
    cacheReadTokens: 500_000,
  },
});

const expectedEstimate = Number(
  (
    COST_PER_MILLION_INPUT_USD +
    0.2 * COST_PER_MILLION_OUTPUT_USD +
    0.5 * COST_PER_MILLION_CACHE_READ_USD
  ).toFixed(4),
);

console.log({
  beforeDay,
  beforeMonth,
  skipped,
  billed,
  listPrice,
  estimated,
  afterEstimate,
  expectedEstimate,
  blendOnly: estimateUsdFromTokens({ totalTokens: 100_000 }),
});

const ok =
  skipped.skipped === true &&
  skipped.addedUsd === 0 &&
  billed.addedUsd === 0.25 &&
  billed.source === "billed" &&
  listPrice.addedUsd === 0.18 &&
  listPrice.source === "list_price" &&
  estimated?.amountUsd === expectedEstimate &&
  afterEstimate.addedUsd === expectedEstimate &&
  afterEstimate.source === "token_estimate";

if (!ok) {
  console.error("FAIL");
  process.exit(1);
}
console.log("PASS");
