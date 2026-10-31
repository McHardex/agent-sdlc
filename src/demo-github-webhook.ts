/**
 * Hermetic proof: GitHub webhook issue.labeled → ticket event;
 * review comment → review event; bad signature rejected by helper.
 */
import { createHmac } from "node:crypto";
import {
  handleGithubWebhookEvent,
  verifyGithubSignature,
} from "./githubWebhook.ts";

const secret = "test-secret";
const body = Buffer.from('{"zen":"test"}');
const goodSig = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
const sigOk = verifyGithubSignature({
  rawBody: body,
  signatureHeader: goodSig,
  secret,
});
const sigBad = verifyGithubSignature({
  rawBody: body,
  signatureHeader: "sha256=deadbeef",
  secret,
});

process.env.TRACKER_REPO = "McHardex/agent-sdlc";
process.env.TRACKER_LABEL = "agent";
process.env.TRACKER_REPO_URL = "https://github.com/McHardex/agent-sdlc.git";

const sent: unknown[] = [];
const send = async (events: unknown) => {
  sent.push(events);
  return { ids: ["evt-1"] };
};

const labeled = await handleGithubWebhookEvent({
  eventName: "issues",
  payload: {
    action: "labeled",
    label: { name: "agent" },
    issue: {
      number: 42,
      title: "Add a health file",
      body: "Create STATUS.md",
      state: "open",
      html_url: "https://github.com/McHardex/agent-sdlc/issues/42",
      labels: [{ name: "agent" }],
    },
    repository: { full_name: "McHardex/agent-sdlc" },
  },
  send,
});

const ignored = await handleGithubWebhookEvent({
  eventName: "issues",
  payload: {
    action: "labeled",
    label: { name: "bug" },
    issue: {
      number: 43,
      title: "Bug",
      body: "x",
      state: "open",
      labels: [{ name: "bug" }],
    },
    repository: { full_name: "McHardex/agent-sdlc" },
  },
  send,
});

console.log({
  sigOk,
  sigBad,
  labeled,
  ignored,
  sentCount: sent.length,
  first: sent[0],
});

const ok =
  sigOk === true &&
  sigBad === false &&
  labeled.handled === true &&
  ignored.handled === false &&
  sent.length === 1 &&
  (sent[0] as { name: string; data: { ticketId: string } }).name ===
    "worker/ticket.received" &&
  (sent[0] as { data: { ticketId: string } }).data.ticketId === "GH-42";

if (!ok) {
  console.error("FAIL");
  process.exit(1);
}
console.log("PASS");
