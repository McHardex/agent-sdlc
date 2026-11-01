import "dotenv/config";
import { runJob } from "./runJob.ts";
import { permissiveCi } from "./ci.ts";
import { memory } from "./memory.ts";
import { loadPlugs } from "./plugs.ts";
import { resolveCoder } from "./resolveCoder.ts";

const plugs = await loadPlugs();
const repoUrl =
  process.env.JIRA_DEFAULT_REPO_URL?.trim() ||
  "https://github.com/McHardex/agent-sdlc.git";

const result = await runJob({
  eventId: `evt-real-${Date.now()}`,
  text: "Change the homepage title to Hello from Cloud Agents",
  repoUrl,
  dailySpendUsd: 0,
  dailyCapUsd: 5,
  monthlySpendUsd: 0,
  monthlyCapUsd: 100,
  jev: plugs.jev,
  coder: await resolveCoder(),
  memory,
  notifier: plugs.notifier,
  ci: permissiveCi,
});

console.log("result", result);
