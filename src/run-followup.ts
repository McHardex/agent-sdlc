import { resolveCloudAgentCoder } from "./resolveCloudAgentCoder.ts";

const coder = await resolveCloudAgentCoder();

const result = await coder.followUp({
  repoUrl: "https://github.com/housinganywhere/agent-sdlc-sandbox.git",
  branch: "agent/1793389114110",
  comment: "Please mention that this was a review follow-up.",
});

console.log("result", result);
