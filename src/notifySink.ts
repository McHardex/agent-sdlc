/**
 * Local notify catcher for UC1 proof when Slack is not configured.
 * Writes the last payload to `.data/last-notify.json`.
 *
 *   NOTIFIER=webhook
 *   NOTIFIER_WEBHOOK_URL=http://127.0.0.1:8788/notify
 *   npx tsx src/notifySink.ts
 */
import { createServer } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { dataRoot } from "./workspacePaths.ts";
import { ensureEnvDataLayout } from "./envData.ts";

const port = Number(process.env.NOTIFY_SINK_PORT ?? 8788);
await ensureEnvDataLayout();
const outFile = path.join(dataRoot(), "last-notify.json");

const server = createServer(async (req, res) => {
  if (req.method === "POST" && req.url === "/notify") {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(chunk as Buffer);
    }
    const raw = Buffer.concat(chunks).toString("utf8");
    let parsed: unknown = raw;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // keep raw string
    }
    await mkdir(path.dirname(outFile), { recursive: true });
    await writeFile(
      outFile,
      JSON.stringify(
        { receivedAt: new Date().toISOString(), payload: parsed },
        null,
        2,
      ),
    );
    console.log("notify sink received →", outFile);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  res.writeHead(404);
  res.end("not found");
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Notify sink on http://127.0.0.1:${port}/notify`);
});
