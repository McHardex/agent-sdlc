/**
 * NotifierPort for Slack incoming webhooks.
 * Soft-fails like the generic webhook notifier — PR links still print to console.
 */
import type { NotifierPort } from "./ports.ts";
import { log } from "./log.ts";
import { htmlToPlain } from "./telegramFormat.ts";

export function createSlackNotifier({
  webhookUrl,
  fetchImpl = fetch,
}: {
  webhookUrl: string;
  fetchImpl?: typeof fetch;
}): NotifierPort {
  if (!webhookUrl.trim()) {
    throw new Error("notifier webhookUrl is required for Slack NotifierPort");
  }

  return {
    async notify({ title, body, bodyIsHtml }) {
      const plain = bodyIsHtml ? htmlToPlain(body) : body;
      log.info("notify", "Sending Slack alert", {
        title,
        preview: plain.slice(0, 200),
      });
      console.log(`NOTIFY → ${title}\n${plain}\n`);

      const text = `*${title}*\n${plain}`;
      try {
        const res = await fetchImpl(webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text,
            blocks: [
              {
                type: "header",
                text: { type: "plain_text", text: title.slice(0, 150) },
              },
              {
                type: "section",
                text: { type: "mrkdwn", text: plain.slice(0, 3000) },
              },
            ],
          }),
        });
        if (!res.ok) {
          log.warn("notify", "Slack webhook failed", {
            status: res.status,
            body: (await res.text()).slice(0, 200),
          });
          return;
        }
        log.info("notify", "Slack alert delivered", { status: res.status });
      } catch (error) {
        log.warn("notify", "Could not reach Slack webhook", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  };
}
