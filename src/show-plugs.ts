/** Print which UC1 adapters are active (no secrets). */
import "dotenv/config";
import { describePlugs, loadPlugs } from "./plugs.ts";
import { ensureDefaultWorkspace } from "./workspace.ts";

await ensureDefaultWorkspace();
const plugs = await loadPlugs();
const summary = await describePlugs();

console.log("UC1 plugs (active workspace)");
console.log({
  ...summary,
  design: "not a port — Cloud Agent Coder MCPs only (put links in the ticket if needed)",
  judgeRole: "decision PA (classify / notify / PR / CI) → routes Cloud Agent Coder",
  hasJudgeClassify: typeof plugs.judge.classify === "function",
});
