import { githubCi, parsePullRequestUrl } from "./githubCi.ts";

const prUrl =
  "https://github.com/housinganywhere/agent-sdlc-sandbox/pull/1";

console.log("parsed", parsePullRequestUrl(prUrl));
console.log("observe", await githubCi.observePullRequest({ prUrl }));
