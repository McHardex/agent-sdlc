/** Print which UC1 adapters are active (no secrets). */
import "dotenv/config";
import { loadPlugs } from "./plugs.ts";
import { canUseJevAi } from "./jevAi.ts";
import { canUseJiraTracker } from "./jiraTracker.ts";
import { coderKind } from "./resolveCoder.ts";

const plugs = loadPlugs();

const trackerKind = canUseJiraTracker()
  ? `jira:${process.env.JIRA_BASE_URL?.replace(/^https?:\/\//, "")}`
  : process.env.TRACKER_REPO?.trim()
    ? `github:${process.env.TRACKER_REPO}`
    : "fake";
const notifierKind = process.env.SLACK_WEBHOOK_URL?.trim()
  ? "slack"
  : process.env.NOTIFY_WEBHOOK_URL?.trim()
    ? "webhook"
    : "console";
const intakeKind = process.env.GITHUB_WEBHOOK_SECRET?.trim()
  ? "github-webhooks"
  : "polling";
const jevKind =
  process.env.JEV_MODE === "rules"
    ? "rules (forced)"
    : canUseJevAi()
      ? "ai-gateway-jev"
      : "rules stand-in";
const ciKind =
  process.env.CI_MODE === "permissive" ? "permissive" : "github-checks";

console.log("UC1 plugs");
console.log({
  tracker: trackerKind,
  trackerNote: canUseJiraTracker()
    ? "Jira preferred when JIRA_* env set"
    : "GitHub Issues; set JIRA_* to switch",
  intake: intakeKind,
  design: "mcp-via-coder (brief URL only; no REST)",
  coder: coderKind(),
  notifier: notifierKind,
  jev: jevKind,
  ci: ciKind,
  hasJevClassify: typeof plugs.jev.classify === "function",
});
