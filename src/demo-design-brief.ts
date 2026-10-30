import type {
  CoderPort,
  ClassifierPort,
  JobRecord,
  MemoryPort,
} from "./ports.ts";
import { runJob } from "./runJob.ts";
import { permissiveCi } from "./ci.ts";
import { notifier } from "./notifier.ts";
import { createScriptedDesign } from "./design.ts";
import { fakeStartTaskResult } from "./demoHelpers.ts";

const rows: JobRecord[] = [];
const memory: MemoryPort = {
  async saveJob(job) {
    rows.push(job);
  },
  async listJobs() {
    return [...rows];
  },
};

const classifier: ClassifierPort = {
  async classify() {
    return { label: "ready_to_code", priority: "P1", confidence: 0.9 };
  },
};

let receivedTask = "";
const coder: CoderPort = {
  async startTask({ task }) {
    receivedTask = task;
    return fakeStartTaskResult({ task });
  },
  async followUp() {
    return { pushed: true as const };
  },
};

const design = createScriptedDesign({
  fileKey: "cfP0AyuQwFo2CTEaWJFq7E",
  nodeId: "0:1",
  title: "Page 1",
  summary: 'CANVAS "Page 1" (0:1) in file agent-sdlc-sandbox',
  url: "https://www.figma.com/design/cfP0AyuQwFo2CTEaWJFq7E?node-id=0-1",
});

const ticketText = "SANDBOX-UI-1: Change the homepage title to match the design file";

const result = await runJob({
  eventId: `design-brief-${Date.now()}`,
  ticketId: `DESIGN-BRIEF-${Date.now()}`,
  text: ticketText,
  repoUrl: "https://github.com/housinganywhere/agent-sdlc-sandbox.git",
  dailySpendUsd: 0,
  dailyCapUsd: 5,
  monthlySpendUsd: 0,
  monthlyCapUsd: 100,
  classifier,
  coder,
  ci: permissiveCi,
  design,
  designFileKey: "cfP0AyuQwFo2CTEaWJFq7E",
  designNodeId: "0:1",
  memory,
  notifier,
});

console.log("result", result);
console.log(
  "brief includes MCP design section",
  receivedTask.includes("## Design context (MCP)"),
);
console.log("brief includes figma url", receivedTask.includes("figma.com/design"));
console.log("brief includes get_design_context", receivedTask.includes("get_design_context"));
console.log("brief preview\n", receivedTask);
if (
  !receivedTask.includes("## Design context (MCP)") ||
  !receivedTask.includes("get_design_context") ||
  !receivedTask.includes("figma.com/design")
) {
  throw new Error("expected MCP design brief");
}
console.log("PASS");

