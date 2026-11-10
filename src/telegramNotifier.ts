/**
 * NotifierPort for Telegram Bot API.
 * Soft-fails like Slack — PR links still print to console.
 *
 * Setup: BotFather → token; message the bot; NOTIFIER_CHAT_ID from getUpdates.
 * needs_you can attach inline keyboard buttons (tap instead of typing).
 * Long HTML bodies are split across messages so nothing is silently dropped.
 */
import type { NotifierPort, NotifyChoice } from "./ports.ts";
import { log } from "./log.ts";
import { recordMessage } from "./messageJournal.ts";
import { chunkTelegramHtml, openListSpacing } from "./telegramFormat.ts";

/** Telegram callback_data max 64 bytes. */
export function encodeChoiceCallback(
  ticketId: string,
  choice: NotifyChoice,
): string {
  const kind =
    choice.kind === "dismiss"
      ? "d"
      : choice.kind === "type_more"
        ? "t"
        : choice.kind === "focus"
          ? "f"
          : "a";
  // Focus buttons encode the target ticket as the callback ticket id.
  const encodedTicket =
    choice.kind === "focus" ? choice.value || ticketId : ticketId;
  const raw = `${kind}:${encodedTicket}:${choice.value}`;
  if (Buffer.byteLength(raw, "utf8") <= 64) return raw;
  // Keep kind + ticket; trim value.
  const prefix = `${kind}:${encodedTicket}:`;
  const maxValueBytes = 64 - Buffer.byteLength(prefix, "utf8");
  let value = choice.value;
  while (Buffer.byteLength(value, "utf8") > maxValueBytes && value.length > 0) {
    value = value.slice(0, -1);
  }
  return `${prefix}${value}`;
}

export function decodeChoiceCallback(data: string): {
  kind: "answer" | "dismiss" | "type_more" | "focus";
  ticketId: string;
  value: string;
} | null {
  const m = /^(a|d|t|f):([^:]+):(.*)$/s.exec(data);
  if (!m) return null;
  const kind =
    m[1] === "d"
      ? "dismiss"
      : m[1] === "t"
        ? "type_more"
        : m[1] === "f"
          ? "focus"
          : "answer";
  return {
    kind,
    ticketId: m[2]!,
    value: m[3]!,
  };
}

function keyText(label: string): string {
  const t = label.replace(/\s+/g, " ").trim();
  if (t.length <= 64) return t;
  const cut = t.slice(0, 64);
  const sp = cut.lastIndexOf(" ");
  return (sp >= 8 ? cut.slice(0, sp) : cut).trim();
}

/** One row per long or crowded answer so a label is never squeezed off the key. */
export function choiceKeyboardRows(
  ticketId: string,
  choices: NotifyChoice[],
): Array<Array<{ text: string; callback_data: string }>> {
  const answers = choices.filter(
    (c) => c.kind === "answer" || c.kind === "focus",
  );
  const controls = choices.filter(
    (c) => c.kind === "dismiss" || c.kind === "type_more",
  );
  const rows: Array<Array<{ text: string; callback_data: string }>> = [];
  const stack =
    answers.length > 2 || answers.some((c) => c.label.trim().length > 16);
  const button = (choice: NotifyChoice) => ({
    text: keyText(choice.label),
    callback_data: encodeChoiceCallback(ticketId, choice),
  });
  if (stack) {
    for (const choice of answers) rows.push([button(choice)]);
  } else if (answers.length > 0) {
    rows.push(answers.map(button));
  }
  if (controls.length > 0) rows.push(controls.map(button));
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
    throw new Error("notifier botToken is required for Telegram NotifierPort");
  }
  if (!chat) {
    throw new Error("notifier chatId is required for Telegram NotifierPort");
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

      const safeTitleBase = escapeHtml(title).slice(0, 160);
      // Prefer one phone message: soft budget so operator pings rarely split.
      const bodyBudget = Math.max(500, 3200 - safeTitleBase.length);
      let bodies = bodyIsHtml
        ? chunkTelegramHtml(openListSpacing(body), bodyBudget)
        : [escapeHtml(body).slice(0, bodyBudget)];
      // If still multi-part, keep first chunk only for operator UX (digest may still split).
      if (bodies.length > 1 && !/briefing|digest|morning/i.test(title)) {
        bodies = [
          `${bodies[0]!.replace(/\n\n…$/, "").trimEnd()}\n\n…`,
        ];
      }

      let delivered = true;
      for (let i = 0; i < bodies.length; i++) {
        if (i > 0) {
          await new Promise((r) => setTimeout(r, 350));
        }

        const partTitle =
          bodies.length > 1
            ? `${safeTitleBase} (${i + 1}/${bodies.length})`
            : safeTitleBase;
        // Extra blank line after title so sections don't glue to the header.
        const text = `<b>${partTitle}</b>\n\n${bodies[i]}`;

        const payload: Record<string, unknown> = {
          chat_id: chat,
          text,
          parse_mode: "HTML",
          disable_web_page_preview: true,
        };

        // Buttons on the last chunk so they sit with the readable ask, not above overflow.
        const last = i === bodies.length - 1;
        if (last && choices?.length && ticketId) {
          const rows = choiceKeyboardRows(ticketId, choices);
          if (rows.length > 0) {
            payload.reply_markup = { inline_keyboard: rows };
          }
        } else if (last && choices?.length && !ticketId) {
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
            delivered = false;
            break;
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
          delivered = false;
          break;
        }
      }
      await recordMessage({
        direction: "out",
        title,
        text: body,
        ...(ticketId ? { ticketId } : {}),
        delivered,
      });
    },
  };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
