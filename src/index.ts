import "dotenv/config";
import express from "express";
import { serve } from "inngest/express";
import { inngest } from "./client.ts";
import { ticketWorker, reviewWorker } from "./worker.ts";
import { morningBriefing } from "./briefingWorker.ts";
import { intakeWorker } from "./intakeWorker.ts";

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
  console.log(`SDLC Control Plane running on port ${PORT}`);
  console.log(
    `Inngest endpoint active at http://localhost:${PORT}/api/inngest`,
  );
});
