/**
 * Hermetic proof: GitHub Issues TrackerPort maps labeled issues → Tickets
 * (incl. designFileKey from Figma URL / explicit markers).
 */
import {
  createGitHubIssuesTracker,
  issueToTicket,
  parseDesignRefs,
  parseOwnerRepo,
} from "./githubTracker.ts";

const parsed = parseOwnerRepo("housinganywhere/agent-sdlc-sandbox");
console.log("parseOwnerRepo", parsed);

console.log(
  "design from url",
  parseDesignRefs(
    "See https://www.figma.com/design/cfP0AyuQwFo2CTEaWJFq7E/Sandbox?node-id=0-1",
  ),
);
console.log(
  "design from markers",
  parseDesignRefs("designFileKey: abc123\ndesignNodeId: 1:2\nDo the thing"),
);

const ticket = issueToTicket({
  issue: {
    number: 7,
    title: "Match homepage title to design",
    body: "Change the homepage title.\n\ndesignFileKey: cfP0AyuQwFo2CTEaWJFq7E\ndesignNodeId: 0:1",
    state: "open",
    labels: [{ name: "agent" }],
  },
  repoUrl: "https://github.com/housinganywhere/agent-sdlc-sandbox.git",
  owner: "housinganywhere",
  repo: "agent-sdlc-sandbox",
});
console.log("issueToTicket", ticket);
if (ticket.url !== "https://github.com/housinganywhere/agent-sdlc-sandbox/issues/7") {
  console.error("FAIL url", ticket.url);
  process.exit(1);
}

const calls: string[] = [];
const tracker = createGitHubIssuesTracker({
  ownerRepo: "housinganywhere/agent-sdlc-sandbox",
  label: "agent",
  token: "test-token",
  fetchImpl: async (input) => {
    const url = String(input);
    calls.push(url);
    return new Response(
      JSON.stringify([
        {
          number: 3,
          title: "Change homepage title",
          body: "Change the homepage title to Hello from GitHub",
          state: "open",
          labels: [{ name: "agent" }],
        },
        {
          number: 4,
          title: "UI from design",
          body: "https://www.figma.com/design/cfP0AyuQwFo2CTEaWJFq7E/x?node-id=0-1",
          state: "open",
          labels: [{ name: "agent" }],
          // should still map; pull_request key would be skipped if present
        },
        {
          number: 99,
          title: "Ignore me I am a PR",
          body: "n/a",
          state: "open",
          labels: [],
          pull_request: {},
        },
      ]),
      { status: 200 },
    );
  },
});

const assigned = await tracker.listAssigned();
console.log("listAssigned", assigned);
console.log("api call", calls[0]);

const ok =
  assigned.length === 2 &&
  assigned[0].id === "GH-3" &&
  assigned[0].repoUrl ===
    "https://github.com/housinganywhere/agent-sdlc-sandbox.git" &&
  assigned[1].designFileKey === "cfP0AyuQwFo2CTEaWJFq7E" &&
  assigned[1].designNodeId === "0:1" &&
  calls[0].includes("labels=agent");

if (!ok) {
  console.error("FAIL");
  process.exit(1);
}
console.log("PASS");
