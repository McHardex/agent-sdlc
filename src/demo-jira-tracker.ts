/**
 * Unit-style check for Jira → Ticket mapping (no network).
 */
import {
  jiraDescriptionToText,
  jiraIssueToTicket,
} from "./jiraTracker.ts";

const adf = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Change title.\n" },
        { type: "text", text: "designFileKey: abc123" },
      ],
    },
  ],
};

const text = jiraDescriptionToText(adf);
if (!text.includes("Change title") || !text.includes("designFileKey: abc123")) {
  throw new Error(`bad ADF flatten: ${text}`);
}

const ticket = jiraIssueToTicket({
  issue: {
    key: "ENG-42",
    fields: { summary: "Homepage title", description: adf },
  },
  repoUrl: "https://github.com/McHardex/agent-sdlc.git",
});

if (ticket.id !== "ENG-42") throw new Error("bad id");
if (ticket.designFileKey !== "abc123") throw new Error("bad design key");
if (!ticket.body.includes("Change title")) throw new Error("bad body");

console.log("PASS", {
  id: ticket.id,
  designFileKey: ticket.designFileKey,
  title: ticket.title,
});
