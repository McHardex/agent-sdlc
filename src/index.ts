import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { serve } from "inngest/express";
import { inngest } from "./client.ts";
import { ticketWorker, reviewWorker } from "./worker.ts";
import { morningBriefing } from "./briefingWorker.ts";
import { ticketIntakeWorker } from "./ticketIntakeWorker.ts";
import { reviewWatchWorker } from "./reviewWatchWorker.ts";
import { healthWorker } from "./healthWorker.ts";
import { improvementWorker } from "./improvementWorker.ts";
import { radarWorker } from "./radarWorker.ts";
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
import { dataRoot, runtimeEnv } from "./workspacePaths.ts";

const app = express();

app.use(express.json());

mountOperatorRoutes(app);

const vendorRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "node_modules");
app.get("/vendor/echarts.min.js", (_req, res) => {
  res.type("js").sendFile(path.join(vendorRoot, "echarts", "dist", "echarts.min.js"));
});
app.get("/vendor/echarts-gl.min.js", (_req, res) => {
  res.type("js").sendFile(path.join(vendorRoot, "echarts-gl", "dist", "echarts-gl.min.js"));
});

const vizRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "viz");
app.get("/viz/theme.css", (_req, res) => {
  res.type("css").sendFile(path.join(vizRoot, "theme.css"));
});
app.get("/viz/forceGraph.js", (_req, res) => {
  res.type("js").sendFile(path.join(vizRoot, "forceGraph.js"));
});
app.get("/viz/usageModel.js", (_req, res) => {
  res.type("js").sendFile(path.join(vizRoot, "usageModel.js"));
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
      reviewWatchWorker,
      healthWorker,
      improvementWorker,
      radarWorker,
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
        env: runtimeEnv(),
        data: dataRoot(),
        host: HOST,
        port: PORT,
        operator: `http://${hostLabel}:${PORT}/`,
        inngest: `http://${hostLabel}:${PORT}/api/inngest`,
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
