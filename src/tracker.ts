/** Fake TrackerPort — default when GitHub auth / Jira are unavailable (see plugs.ts). */
import type { TrackerPort } from "./ports.ts";

/** Throwaway Figma file created for agent-sdlc sandbox demos. */
const SANDBOX_FIGMA_FILE = "cfP0AyuQwFo2CTEaWJFq7E";

export const tracker: TrackerPort = {
  async listAssigned() {
    return [
      {
        id: "SANDBOX-1",
        title: "Change homepage title",
        body: "Change the homepage title to Hello from tracker",
        repoUrl: "https://github.com/housinganywhere/agent-sdlc-sandbox.git",
        url: "https://github.com/housinganywhere/agent-sdlc-sandbox/issues?q=SANDBOX-1",
      },
      {
        id: "SANDBOX-UI-1",
        title: "Match homepage title to design",
        body: "Change the homepage title to match the design file",
        repoUrl: "https://github.com/housinganywhere/agent-sdlc-sandbox.git",
        url: "https://www.figma.com/design/cfP0AyuQwFo2CTEaWJFq7E",
        designFileKey: SANDBOX_FIGMA_FILE,
        designNodeId: "0:1",
      },
    ];
  },
};
