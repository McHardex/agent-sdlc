import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { serve } from "inngest/express";
import { inngest } from "./client.ts";
import { ticketWorker, reviewWorker } from "./worker.ts";
import { morningBriefing } from "./briefingWorker.ts";
import { intakeWorker } from "./intakeWorker.ts";
import { canUseJevAi } from "./jevAi.ts";
import { canUseGithubTracker } from "./githubTracker.ts";
import { canUseJiraTracker } from "./jiraTracker.ts";
import { coderKind } from "./resolveCoder.ts";
import {
  handleGithubWebhookEvent,
  verifyGithubSignature,
} from "./githubWebhook.ts";
import { log } from "./log.ts";

function describePlugs() {
  const tracker = canUseJiraTracker()
    ? `jira:${process.env.JIRA_BASE_URL?.replace(/^https?:\/\//, "")}`
    : canUseGithubTracker()
      ? "github:label-search (repo from each issue)"
      : "fake";
  const notifier = process.env.SLACK_WEBHOOK_URL?.trim()
    ? "slack"
    : process.env.NOTIFY_WEBHOOK_URL?.trim()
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
  const ticketsIn =
    process.env.GITHUB_WEBHOOK_SECRET?.trim()
      ? "github-webhooks (+ 15m poll backup)"
      : "polling every 15m";

  return {
    tickets: tracker,
    ticketIntake: ticketsIn,
    coder: coderKind(),
    alerts: notifier,
    judgment: jev,
    checks: ci,
  };
}

const app = express();

// Keep raw bytes for GitHub webhook HMAC before JSON parsing.
app.use(
  express.json({
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  }),
);

app.post("/api/github/webhook", async (req, res) => {
  const secret = process.env.GITHUB_WEBHOOK_SECRET?.trim();
  if (!secret) {
    log.warn("github-webhook", "Webhook hit but GITHUB_WEBHOOK_SECRET is unset");
    res.status(503).json({ ok: false, error: "webhooks not configured" });
    return;
  }

  const rawBody =
    (req as express.Request & { rawBody?: Buffer }).rawBody ??
    Buffer.from(JSON.stringify(req.body ?? {}));
  const signature = req.header("x-hub-signature-256") ?? undefined;
  if (!verifyGithubSignature({ rawBody, signatureHeader: signature, secret })) {
    log.warn("github-webhook", "Bad signature — ignoring");
    res.status(401).json({ ok: false, error: "bad signature" });
    return;
  }

  const eventName = req.header("x-github-event") ?? "";
  try {
    const result = await handleGithubWebhookEvent({
      eventName,
      payload: (req.body ?? {}) as Record<string, unknown>,
    });
    log.info("github-webhook", result.handled ? "Handled event" : "Ignored event", {
      eventName,
      detail: result.detail,
      eventIds: result.eventIds ?? [],
    });
    res.status(200).json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const hint =
      /fetch failed|ECONNREFUSED/i.test(message)
        ? " — is Inngest Dev running? (npx inngest-cli@latest dev -u http://localhost:3000/api/inngest)"
        : "";
    log.error("github-webhook", "Handler failed", {
      eventName,
      error: `${message}${hint}`,
    });
    res.status(500).json({ ok: false, error: "handler failed" });
  }
});

app.use(
  "/api/inngest",
  serve({
    client: inngest,
    functions: [ticketWorker, reviewWorker, morningBriefing, intakeWorker],
  }),
);

const publicDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "public",
);

app.get("/checkout", (_req, res) => {
  res.sendFile(path.join(publicDir, "checkout.html"));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  log.info("boot", "Control plane is up", {
    port: Number(PORT),
    inngest: `http://localhost:${PORT}/api/inngest`,
    githubWebhook: `http://localhost:${PORT}/api/github/webhook`,
  });
  log.info("boot", "Connected pieces", describePlugs());
});
