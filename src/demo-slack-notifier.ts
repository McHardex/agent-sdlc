/** Hermetic proof: Slack notifier POSTs Slack-shaped JSON. */
import { createSlackNotifier } from "./slackNotifier.ts";

const posts: Array<{ url: string; body: string }> = [];

const notifier = createSlackNotifier({
  webhookUrl: "https://hooks.slack.com/services/T/B/X",
  fetchImpl: async (input, init) => {
    posts.push({
      url: String(input),
      body: String(init?.body ?? ""),
    });
    return new Response("ok", { status: 200 });
  },
});

await notifier.notify({
  title: "PR ready for your review",
  body: "https://github.com/McHardex/agent-sdlc/pull/19",
});

const payload = JSON.parse(posts[0]?.body ?? "{}") as {
  text?: string;
  blocks?: Array<{ type?: string }>;
};

const ok =
  posts.length === 1 &&
  posts[0].url.includes("hooks.slack.com") &&
  Boolean(payload.text?.includes("PR ready")) &&
  Boolean(payload.text?.includes("pull/19")) &&
  Array.isArray(payload.blocks) &&
  payload.blocks.length >= 2;

if (!ok) {
  console.error("FAIL", posts);
  process.exit(1);
}
console.log("PASS", { text: payload.text, blockTypes: payload.blocks?.map((b) => b.type) });
