import "dotenv/config";
import express from "express";
import { serve } from "inngest/express";
import { inngest } from "./client.ts";
import { ticketWorker, reviewWorker } from "./worker.ts";
import { morningBriefing } from "./briefingWorker.ts";
import { intakeWorker } from "./intakeWorker.ts";
import { canUseJevAi } from "./jevAi.ts";
import { canUseJiraTracker } from "./jiraTracker.ts";
import { coderKind } from "./resolveCoder.ts";
import { log } from "./log.ts";

function describePlugs() {
  const tracker = canUseJiraTracker()
    ? `jira:${process.env.JIRA_BASE_URL?.replace(/^https?:\/\//, "")}`
    : process.env.TRACKER_REPO?.trim()
      ? `github:${process.env.TRACKER_REPO}`
      : "fake";
  const notifier = process.env.NOTIFY_WEBHOOK_URL?.trim()
    ? "webhook"
    : "console";
  const jev =
    process.env.JEV_MODE === "rules"
      ? "rules"
      : canUseJevAi()
        ? "ai"
        : "rules";
  const ci =
    process.env.CI_MODE === "permissive" ? "permissive" : "github-checks";

  return {
    tickets: tracker,
    coder: coderKind(),
    alerts: notifier,
    judgment: jev,
    checks: ci,
  };
}

const app = express();
app.use(express.json());

app.use(
  "/api/inngest",
  serve({
    client: inngest,
    functions: [ticketWorker, reviewWorker, morningBriefing, intakeWorker],
  }),
);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  log.info("boot", "Control plane is up", {
    port: Number(PORT),
    inngest: `http://localhost:${PORT}/api/inngest`,
  });
  log.info("boot", "Connected pieces", describePlugs());
});
