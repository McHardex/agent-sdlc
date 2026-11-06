import "dotenv/config";
import express from "express";
import { serve } from "inngest/express";
import { inngest } from "./client.ts";
import { ticketWorker, reviewWorker } from "./worker.ts";
import { morningBriefing } from "./briefingWorker.ts";
import { ticketIntakeWorker } from "./ticketIntakeWorker.ts";
import { skillsUpdateWorker } from "./skillsUpdateWorker.ts";
import {
  handleGithubWebhookEvent,
  verifyGithubSignature,
} from "./githubWebhook.ts";
import { describePlugs } from "./plugs.ts";
import { mountOperatorRoutes } from "./operatorApi.ts";
import {
  isLoopbackHost,
  warnIfOperatorExposedWithoutToken,
} from "./operatorAuth.ts";
import {
  ensureDefaultWorkspace,
  getEffectiveSettings,
  migrateAllWorkspaceConfigs,
} from "./workspace.ts";
import { startTelegramInbox } from "./telegramInbox.ts";
import { log } from "./log.ts";

const app = express();

// Keep raw bytes for GitHub webhook HMAC before JSON parsing.
app.use(
  express.json({
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  }),
);

mountOperatorRoutes(app);

app.post("/api/github/webhook", async (req, res) => {
  const settings = await getEffectiveSettings();
  const secret = settings.ticketIntakeWebhookSecret;
  if (!secret) {
    log.warn("github-webhook", "Webhook hit but no secret configured");
    const { alertWebhookFailure } = await import("./webhookHealth.ts");
    await alertWebhookFailure(
      "Webhook received but no secret is configured on this profile (503).",
    );
    res.status(503).json({ ok: false, error: "webhooks not configured" });
    return;
  }

  const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody;
  if (!rawBody?.length) {
    log.warn("github-webhook", "Missing raw body for HMAC — reject");
    res.status(400).json({ ok: false, error: "missing raw body" });
    return;
  }
  const signature = req.header("x-hub-signature-256") ?? undefined;
  if (!verifyGithubSignature({ rawBody, signatureHeader: signature, secret })) {
    log.warn("github-webhook", "Bad signature — ignoring");
    const { alertWebhookFailure } = await import("./webhookHealth.ts");
    await alertWebhookFailure(
      "Bad webhook signature (401). GitHub secret may not match the operator profile.",
    );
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
    functions: [
      ticketWorker,
      reviewWorker,
      morningBriefing,
      ticketIntakeWorker,
      skillsUpdateWorker,
    ],
  }),
);

const PORT = Number(process.env.PORT || 3000);
const HOST = (process.env.HOST?.trim() || "127.0.0.1").trim();

async function boot() {
  await ensureDefaultWorkspace();
  const migrated = await migrateAllWorkspaceConfigs();
  if (migrated > 0) {
    log.info("boot", "Migrated legacy workspace config files", { count: migrated });
  }
  warnIfOperatorExposedWithoutToken(HOST);
  app.listen(PORT, HOST, () => {
    void (async () => {
      const plugs = await describePlugs();
      const hostLabel = isLoopbackHost(HOST) ? "localhost" : HOST;
      log.info("boot", "Control plane is up", {
        host: HOST,
        port: PORT,
        operator: `http://${hostLabel}:${PORT}/`,
        inngest: `http://${hostLabel}:${PORT}/api/inngest`,
        githubWebhook: `http://${hostLabel}:${PORT}/api/github/webhook`,
      });
      log.info("boot", "Connected pieces", plugs);
      // Warm Cursor local Ask (no model charge) so brief/stack skips cold import.
      const { warmManagerLlm } = await import("./managerLlm.ts");
      const settings = await getEffectiveSettings();
      void warmManagerLlm(settings.cloudAgentCoderApiKey || undefined);
      const ns = settings.notifierSettings;
      const telegramInboxActive =
        ns.kind === "telegram" &&
        ns.botToken.trim().length > 0 &&
        ns.chatId.trim().length > 0;
      if (telegramInboxActive) {
        startTelegramInbox();
        log.info(
          "boot",
          "Telegram inbox listening — reply in natural language to open needs_you",
        );
      }
    })();
  });
}

boot().catch((error) => {
  console.error(error);
  process.exit(1);
});
