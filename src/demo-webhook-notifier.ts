/** Hermetic proof: webhook NotifierPort POSTs title/body JSON. */
import { createWebhookNotifier } from "./webhookNotifier.ts";

const posts: Array<{ url: string; body: string }> = [];

const notifier = createWebhookNotifier({
  url: "https://example.test/hooks/agent",
  fetchImpl: async (input, init) => {
    posts.push({
      url: String(input),
      body: String(init?.body ?? ""),
    });
    return new Response("ok", { status: 200 });
  },
});

await notifier.notify({
  title: "PR ready",
  body: "https://github.com/example/test/pull/1",
});

const payload = JSON.parse(posts[0]?.body ?? "{}") as {
  title?: string;
  body?: string;
  text?: string;
};

const ok =
  posts.length === 1 &&
  posts[0].url === "https://example.test/hooks/agent" &&
  payload.title === "PR ready" &&
  payload.body?.includes("pull/1") &&
  payload.text?.includes("PR ready");

if (!ok) {
  console.error("FAIL", posts);
  process.exit(1);
}
console.log("PASS", payload);
