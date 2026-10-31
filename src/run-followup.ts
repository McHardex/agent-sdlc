import { resolveCoder } from "./resolveCoder.ts";

const coder = await resolveCoder();

const result = await coder.followUp({
  repoUrl: "https://github.com/housinganywhere/agent-sdlc-sandbox.git",
  branch: "agent/1793389114110",
  comment: "Please mention that this was a review follow-up.",
});

console.log("result", result);
