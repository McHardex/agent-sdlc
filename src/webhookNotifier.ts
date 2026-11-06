/**
 * NotifierPort that POSTs JSON to a webhook URL (Slack incoming, Zapier, …).
 * Soft-fails: always prints to the console so a down sink cannot hide PR links
 * or abort the job after a PR already opened.
 */
import type { NotifierPort } from "./ports.ts";
import { log } from "./log.ts";
import { htmlToPlain } from "./telegramFormat.ts";

export function createWebhookNotifier({
  url,
  fetchImpl = fetch,
}: {
  url: string;
  fetchImpl?: typeof fetch;
}): NotifierPort {
  if (!url.trim()) {
    throw new Error("notifier webhookUrl is required for webhook NotifierPort");
  }

  return {
    async notify({ title, body, bodyIsHtml }) {
      const plain = bodyIsHtml ? htmlToPlain(body) : body;
      log.info("notify", "Sending alert", {
        title,
        preview: plain.slice(0, 200),
      });
      // Always print the full payload — observability if the sink is down.
      console.log(`NOTIFY → ${title}\n${plain}\n`);
      try {
        const res = await fetchImpl(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title,
            body: plain,
            text: `${title}\n${plain}`,
          }),
        });
        if (!res.ok) {
          log.warn("notify", "Alert webhook failed", {
            status: res.status,
            body: (await res.text()).slice(0, 200),
          });
          return;
        }
        log.info("notify", "Alert delivered", { status: res.status });
      } catch (error) {
        log.warn(
          "notify",
          "Could not reach the alert webhook (is notifySink running?)",
          {
            error: error instanceof Error ? error.message : String(error),
          },
        );
      }
    },
  };
}
