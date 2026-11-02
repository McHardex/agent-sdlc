/**
 * NotifierPort for Telegram Bot API.
 * Soft-fails like Slack — PR links still print to console.
 *
 * Setup: BotFather → token; message the bot; TELEGRAM_CHAT_ID from getUpdates.
 * needs_you can attach inline keyboard buttons (tap instead of typing).
 * Long HTML bodies are split across messages so nothing is silently dropped.
 */
import type { NotifierPort, NotifyChoice } from "./ports.ts";
import { log } from "./log.ts";
import { chunkTelegramHtml } from "./telegramFormat.ts";

/** Telegram callback_data max 64 bytes. */
export function encodeChoiceCallback(
  ticketId: string,
  choice: NotifyChoice,
): string {
  const kind =
    choice.kind === "dismiss" ? "d" : choice.kind === "type_more" ? "t" : "a";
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
  kind: "answer" | "dismiss" | "type_more";
  ticketId: string;
  value: string;
} | null {
  const m = /^(a|d|t):([^:]+):(.*)$/s.exec(data);
  if (!m) return null;
  const kind =
    m[1] === "d" ? "dismiss" : m[1] === "t" ? "type_more" : "answer";
  return {
    kind,
    ticketId: m[2]!,
    value: m[3]!,
  };
}

/** Answer options on their own row(s); Type instead… + Skip on a control row. */
export function choiceKeyboardRows(
  ticketId: string,
  choices: NotifyChoice[],
): Array<Array<{ text: string; callback_data: string }>> {
  const answers = choices.filter((c) => c.kind === "answer");
  const controls = choices.filter(
    (c) => c.kind === "dismiss" || c.kind === "type_more",
  );
  const rows: Array<Array<{ text: string; callback_data: string }>> = [];
  if (answers.length > 0) {
    rows.push(
      answers.map((choice) => ({
        text: choice.label.slice(0, 64),
        callback_data: encodeChoiceCallback(ticketId, choice),
      })),
    );
  }
  if (controls.length > 0) {
    rows.push(
      controls.map((choice) => ({
        text: choice.label.slice(0, 64),
        callback_data: encodeChoiceCallback(ticketId, choice),
      })),
    );
  }
  return rows;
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
    async notify({ title, body, bodyIsHtml, choices, ticketId }) {
      log.info("notify", "Sending Telegram alert", {
        title,
        preview: body.slice(0, 200),
        choices: choices?.length ?? 0,
        ticketId: ticketId ?? null,
        bodyIsHtml: Boolean(bodyIsHtml),
        chars: body.length,
      });
      console.log(`NOTIFY → ${title}\n${body}\n`);

      const safeTitleBase = escapeHtml(title).slice(0, 180);
      // Telegram hard limit 4096; leave room for title + " (2/3)" + gaps.
      const bodyBudget = Math.max(500, 3900 - safeTitleBase.length);
      const bodies = bodyIsHtml
        ? chunkTelegramHtml(body, bodyBudget)
        : [escapeHtml(body).slice(0, bodyBudget)];

      for (let i = 0; i < bodies.length; i++) {
        // Pace multi-part digests so Telegram rate limits don't drop later parts.
        if (i > 0) {
          await new Promise((r) => setTimeout(r, 350));
        }

        const partTitle =
          bodies.length > 1
            ? `${safeTitleBase} (${i + 1}/${bodies.length})`
            : safeTitleBase;
        const text = `<b>${partTitle}</b>\n\n${bodies[i]}`;

        const payload: Record<string, unknown> = {
          chat_id: chat,
          text,
          parse_mode: "HTML",
          // Digests are dense with links — previews make the thread noisy.
          disable_web_page_preview: true,
        };

        // Buttons only on the first chunk (choices belong with the ask).
        if (i === 0 && choices?.length && ticketId) {
          const rows = choiceKeyboardRows(ticketId, choices);
          if (rows.length > 0) {
            payload.reply_markup = { inline_keyboard: rows };
          }
        } else if (i === 0 && choices?.length && !ticketId) {
          log.warn("notify", "Choices dropped — ticketId required for buttons", {
            title,
            choices: choices.length,
          });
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
              part: i + 1,
              of: bodies.length,
              body: (await res.text()).slice(0, 200),
            });
            return;
          }
          log.info("notify", "Telegram alert delivered", {
            status: res.status,
            part: i + 1,
            of: bodies.length,
          });
        } catch (error) {
          log.warn("notify", "Could not reach Telegram", {
            error: error instanceof Error ? error.message : String(error),
            part: i + 1,
            of: bodies.length,
          });
          return;
        }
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
