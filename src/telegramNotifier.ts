/**
 * NotifierPort for Telegram Bot API.
 * Soft-fails like Slack — PR links still print to console.
 *
 * Setup: BotFather → token; message the bot; TELEGRAM_CHAT_ID from getUpdates.
 * needs_you can attach inline keyboard buttons (tap instead of typing).
 */
import type { NotifierPort, NotifyChoice } from "./ports.ts";
import { log } from "./log.ts";

/** Telegram callback_data max 64 bytes. */
export function encodeChoiceCallback(
  ticketId: string,
  choice: NotifyChoice,
): string {
  const kind = choice.kind === "dismiss" ? "d" : "a";
  const raw = `${kind}:${ticketId}:${choice.value}`;
  if (Buffer.byteLength(raw, "utf8") <= 64) return raw;
  // Keep kind + ticket; trim value.
  const prefix = `${kind}:${ticketId}:`;
  const maxValueBytes = 64 - Buffer.byteLength(prefix, "utf8");
  let value = choice.value;
  while (Buffer.byteLength(value, "utf8") > maxValueBytes && value.length > 0) {
    value = value.slice(0, -1);
  }
  return `${prefix}${value}`;
}

export function decodeChoiceCallback(data: string): {
  kind: "answer" | "dismiss";
  ticketId: string;
  value: string;
} | null {
  const m = /^(a|d):([^:]+):(.*)$/s.exec(data);
  if (!m) return null;
  return {
    kind: m[1] === "d" ? "dismiss" : "answer",
    ticketId: m[2]!,
    value: m[3]!,
  };
}

export function createTelegramNotifier({
  botToken,
  chatId,
  fetchImpl = fetch,
}: {
  botToken: string;
  chatId: string;
  fetchImpl?: typeof fetch;
}): NotifierPort {
  const token = botToken.trim();
  const chat = chatId.trim();
  if (!token) {
    throw new Error("TELEGRAM_BOT_TOKEN is required for Telegram NotifierPort");
  }
  if (!chat) {
    throw new Error("TELEGRAM_CHAT_ID is required for Telegram NotifierPort");
  }

  const url = `https://api.telegram.org/bot${token}/sendMessage`;

  return {
    async notify({ title, body, choices, ticketId }) {
      log.info("notify", "Sending Telegram alert", {
        title,
        preview: body.slice(0, 200),
        choices: choices?.length ?? 0,
      });
      console.log(`NOTIFY → ${title}\n${body}\n`);

      // Telegram parse_mode HTML — escape user/ticket text.
      const safeTitle = escapeHtml(title).slice(0, 200);
      const safeBody = escapeHtml(body).slice(0, 3500);
      const text = `<b>${safeTitle}</b>\n${safeBody}`;

      const payload: Record<string, unknown> = {
        chat_id: chat,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: false,
      };

      if (choices?.length && ticketId) {
        payload.reply_markup = {
          inline_keyboard: [
            choices.map((choice) => ({
              text: choice.label.slice(0, 64),
              callback_data: encodeChoiceCallback(ticketId, choice),
            })),
          ],
        };
      }

      try {
        const res = await fetchImpl(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          log.warn("notify", "Telegram sendMessage failed", {
            status: res.status,
            body: (await res.text()).slice(0, 200),
          });
          return;
        }
        log.info("notify", "Telegram alert delivered", { status: res.status });
      } catch (error) {
        log.warn("notify", "Could not reach Telegram", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
