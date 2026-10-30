/**
 * Hermetic proof: GH tickets get an issue comment payload; others are skipped.
 */
import {
  commentOnGithubIssue,
  githubIssueNumber,
} from "./githubIssueComment.ts";

console.log("GH-4 →", githubIssueNumber("GH-4"));
console.log("SANDBOX-1 →", githubIssueNumber("SANDBOX-1"));

const posts: Array<{ url: string; body: string }> = [];

const noted = await commentOnGithubIssue({
  repoUrl: "https://github.com/housinganywhere/agent-sdlc-sandbox.git",
  ticketId: "GH-4",
  body: "Opened a PR for review:\nhttps://github.com/housinganywhere/agent-sdlc-sandbox/pull/9",
  token: "test-token",
  fetchImpl: async (input, init) => {
    posts.push({ url: String(input), body: String(init?.body ?? "") });
    return new Response(JSON.stringify({ id: 1 }), { status: 201 });
  },
});

const skipped = await commentOnGithubIssue({
  repoUrl: "https://github.com/housinganywhere/agent-sdlc-sandbox.git",
  ticketId: "SANDBOX-1",
  body: "should not post",
  token: "test-token",
  fetchImpl: async () => {
    throw new Error("should not fetch");
  },
});

console.log("noted", noted);
console.log("skipped", skipped);
console.log("post", posts[0]);

const ok =
  githubIssueNumber("GH-4") === 4 &&
  githubIssueNumber("SANDBOX-1") === null &&
  noted.commented === true &&
  skipped.commented === false &&
  posts.length === 1 &&
  posts[0].url.includes("/issues/4/comments") &&
  posts[0].body.includes("pull/9");

if (!ok) {
  console.error("FAIL");
  process.exit(1);
}
console.log("PASS");
