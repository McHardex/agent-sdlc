import "dotenv/config";
import { runJob } from "./runJob.ts";
import { permissiveCi } from "./ci.ts";
import { memory } from "./memory.ts";
import { loadPlugs } from "./plugs.ts";
import { resolveCloudAgentCoder } from "./resolveCloudAgentCoder.ts";

const plugs = await loadPlugs();
const repoUrl =
  process.env.TRACKER_DEFAULT_REPO_URL?.trim() ||
  "https://github.com/McHardex/agent-sdlc.git";

const result = await runJob({
  eventId: `evt-real-${Date.now()}`,
  text: "Change the homepage title to Hello from Cloud Agents",
  repoUrl,
  dailySpendUsd: 0,
  dailyCapUsd: 5,
  monthlySpendUsd: 0,
  monthlyCapUsd: 100,
  judge: plugs.judge,
  coder: await resolveCloudAgentCoder(),
  memory,
  notifier: plugs.notifier,
  ci: permissiveCi,
});

console.log("result", result);
