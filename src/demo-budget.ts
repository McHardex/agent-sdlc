import {
  getTodaySpendUsd,
  getMonthSpendUsd,
  recordPrSpend,
  COST_PER_PR_USD,
} from "./budget.ts";

const beforeDay = await getTodaySpendUsd();
const beforeMonth = await getMonthSpendUsd();
const afterOne = await recordPrSpend();
const afterTwo = await recordPrSpend();

console.log({
  beforeDay,
  beforeMonth,
  afterOne,
  afterTwo,
  COST_PER_PR_USD,
});
