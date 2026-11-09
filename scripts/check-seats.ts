import "dotenv/config";
import { getEffectiveSettings } from "../src/workspace.ts";
import { listCloudAgents } from "../src/cloudAgentPrune.ts";

async function main() {
  const s = await getEffectiveSettings();
  console.log("maxCloudAgentSeats:", s.maxCloudAgentSeats);
  console.log("env MAX_CLOUD_AGENT_SEATS:", process.env.MAX_CLOUD_AGENT_SEATS || "(unset)");

  const active = await listCloudAgents({ includeArchived: false });
  const withArchived = await listCloudAgents({ includeArchived: true, limit: 100 });
  const byStatus = new Map<string, number>();
  for (const a of withArchived) {
    const st = (a.status || "?").toUpperCase();
    byStatus.set(st, (byStatus.get(st) || 0) + 1);
  }
  console.log("non-archived now:", active.length);
  console.log("sample page statuses (includeArchived):", Object.fromEntries(byStatus));
  console.log("non-archived status mix:", [...active.reduce((m,a)=>{m.set(a.status||"?",(m.get(a.status||"?")||0)+1);return m}, new Map())]);
}
main();
