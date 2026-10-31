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
  design: "mcp-via-coder (brief URL only; no REST)",
  hasJevClassify: typeof plugs.jev.classify === "function",
});
