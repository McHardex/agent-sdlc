/**
 * NotifierPort that POSTs JSON to a webhook URL (Slack incoming, Zapier, …).
 * Soft-fails: always prints to the console so a down sink cannot hide PR links
 * or abort the job after a PR already opened.
 */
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
      console.log(`NOTIFY → ${title}\n${body}\n`);
      try {
        const res = await fetchImpl(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title, body, text: `${title}\n${body}` }),
        });
        if (!res.ok) {
          console.log(
            `notify webhook failed ${res.status}: ${(await res.text()).slice(0, 200)}`,
          );
        }
      } catch (error) {
        console.log(
          "notify webhook unreachable (is notifySink running?):",
          error instanceof Error ? error.message : String(error),
        );
      }
    },
  };
}
