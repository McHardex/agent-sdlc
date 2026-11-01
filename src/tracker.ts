/** Fake TrackerPort — default when GitHub auth / Jira are unavailable (see plugs.ts). */
import type { TrackerPort } from "./ports.ts";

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
    ];
  },
};
