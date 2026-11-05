import "dotenv/config";
import express from "express";
import { serve } from "inngest/express";
import { inngest } from "./client.ts";
import { ticketWorker, reviewWorker } from "./worker.ts";
import { morningBriefing } from "./briefingWorker.ts";
import { intakeWorker } from "./intakeWorker.ts";
import { skillsUpdateWorker } from "./skillsUpdateWorker.ts";
import {
  handleGithubWebhookEvent,
  verifyGithubSignature,
} from "./githubWebhook.ts";
import { describePlugs } from "./plugs.ts";
import { mountOperatorRoutes } from "./operatorApi.ts";
import { ensureDefaultWorkspace, getEffectiveSettings } from "./workspace.ts";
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
  const secret = settings.githubWebhookSecret;
  if (!secret) {
    log.warn("github-webhook", "Webhook hit but no secret configured");
    const { alertWebhookFailure } = await import("./webhookHealth.ts");
    await alertWebhookFailure(
      "Webhook received but no secret is configured on this profile (503).",
    );
    res.status(503).json({ ok: false, error: "webhooks not configured" });
    return;
  }

  const rawBody =
    (req as express.Request & { rawBody?: Buffer }).rawBody ??
    Buffer.from(JSON.stringify(req.body ?? {}));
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
      intakeWorker,
      skillsUpdateWorker,
    ],
  }),
);

const PORT = process.env.PORT || 3000;

async function boot() {
  await ensureDefaultWorkspace();
  app.listen(PORT, () => {
    void (async () => {
      const plugs = await describePlugs();
      log.info("boot", "Control plane is up", {
        port: Number(PORT),
        operator: `http://localhost:${PORT}/`,
        inngest: `http://localhost:${PORT}/api/inngest`,
        githubWebhook: `http://localhost:${PORT}/api/github/webhook`,
      });
      log.info("boot", "Connected pieces", plugs);
      // Warm Cursor local Ask (no model charge) so brief/stack skips cold import.
      const { warmManagerAsk } = await import("./managerAsk.ts");
      const settings = await getEffectiveSettings();
      void warmManagerAsk(settings.cursorApiKey || undefined);
      startTelegramInbox();
      log.info(
        "boot",
        "Telegram inbox listening (when alerts = telegram) — reply in natural language to open needs_you",
      );
    })();
  });
}

boot().catch((error) => {
  console.error(error);
  process.exit(1);
});
