/** NotifierPort that POSTs JSON to a webhook URL (Slack incoming, Zapier, …). */
import type { NotifierPort } from "./ports.ts";

export function createWebhookNotifier({
  url,
  fetchImpl = fetch,
}: {
  url: string;
  fetchImpl?: typeof fetch;
}): NotifierPort {
  if (!url.trim()) {
    throw new Error("NOTIFY_WEBHOOK_URL is required for webhook NotifierPort");
  }

  return {
    async notify({ title, body }) {
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, body, text: `${title}\n${body}` }),
      });
      if (!res.ok) {
        throw new Error(
          `Notify webhook ${res.status}: ${await res.text()}`,
        );
      }
    },
  };
}
