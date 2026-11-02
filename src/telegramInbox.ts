/**
 * Telegram long-poll inbox → processHumanReply.
 * Handles free-text messages and inline-button callbacks (needs_you choices).
 * Works on localhost (no public URL). Slack can call the same processor later.
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { dataRoot, getEffectiveSettings } from "./workspace.ts";
import { loadPlugs } from "./plugs.ts";
import { memory } from "./memory.ts";
import { processHumanReply } from "./processHumanReply.ts";
import { resolveCoder } from "./resolveCoder.ts";
import { decodeChoiceCallback } from "./telegramNotifier.ts";
import { resolveTelegramMessageText } from "./telegramVoice.ts";
import { log } from "./log.ts";

const OFFSET_FILE = () => path.join(dataRoot(), "telegram-offset.json");

async function readOffset(): Promise<number> {
  try {
    const raw = await readFile(OFFSET_FILE(), "utf8");
    const data = JSON.parse(raw) as { offset?: number };
    return Number(data.offset) || 0;
  } catch {
    return 0;
  }
}

async function writeOffset(offset: number) {
  await mkdir(dataRoot(), { recursive: true });
  await writeFile(
    OFFSET_FILE(),
    JSON.stringify({ offset }, null, 2) + "\n",
    "utf8",
  );
}

type TelegramUpdate = {
  update_id: number;
  message?: {
    text?: string;
    chat?: { id?: number };
    from?: { is_bot?: boolean };
    voice?: { file_id: string; duration?: number; mime_type?: string };
    audio?: { file_id: string; duration?: number; mime_type?: string };
    video_note?: { file_id: string; duration?: number };
  };
  callback_query?: {
    id: string;
    data?: string;
    from?: { is_bot?: boolean };
    message?: { chat?: { id?: number } };
  };
};

/**
 * Background loop: getUpdates long poll while Telegram is the alert channel.
 */
export function startTelegramInbox(): void {
  void (async () => {
    let backoffMs = 2000;
    for (;;) {
      try {
        const settings = await getEffectiveSettings();
        if (
          settings.notifier !== "telegram" ||
          !settings.telegramBotToken ||
          !settings.telegramChatId
        ) {
          await sleep(15_000);
          continue;
        }

        const offset = await readOffset();
        const url = new URL(
          `https://api.telegram.org/bot${settings.telegramBotToken}/getUpdates`,
        );
        url.searchParams.set("timeout", "25");
        url.searchParams.set("offset", String(offset));
        url.searchParams.set(
          "allowed_updates",
          JSON.stringify(["message", "callback_query"]),
        );

        const res = await fetch(url, { signal: AbortSignal.timeout(35_000) });
        if (!res.ok) {
          log.warn("telegram-inbox", "getUpdates failed", {
            status: res.status,
            body: (await res.text()).slice(0, 200),
          });
          await sleep(backoffMs);
          backoffMs = Math.min(backoffMs * 2, 60_000);
          continue;
        }

        const data = (await res.json()) as {
          ok?: boolean;
          result?: TelegramUpdate[];
        };
        backoffMs = 2000;
        const updates = data.result ?? [];
        if (updates.length === 0) continue;

        const allowedChat = settings.telegramChatId.trim();
        const token = settings.telegramBotToken;
        const plugs = await loadPlugs();
        let coder: Awaited<ReturnType<typeof resolveCoder>> | undefined;
        try {
          coder = await resolveCoder();
        } catch {
          coder = undefined;
        }
        for (const update of updates) {
          await writeOffset(update.update_id + 1);

          const cb = update.callback_query;
          if (cb) {
            const chatId = String(cb.message?.chat?.id ?? "");
            if (chatId !== allowedChat || cb.from?.is_bot) continue;
            await answerCallback(token, cb.id);
            const decoded = cb.data ? decodeChoiceCallback(cb.data) : null;
            if (!decoded) {
              log.warn("telegram-inbox", "Unknown callback_data", {
                data: cb.data ?? null,
              });
              continue;
            }
            try {
              if (decoded.kind === "type_more") {
                await plugs.notifier.notify({
                  title: "Type your answer",
                  body: [
                    `Ticket: ${decoded.ticketId}`,
                    "",
                    "Reply in this chat with your decision (and any extra facts).",
                    "Buttons stay valid until you answer or Skip.",
                  ].join("\n"),
                  ticketId: decoded.ticketId,
                });
                log.info("telegram-inbox", "Handled Type instead", {
                  ticket: decoded.ticketId,
                });
                continue;
              }
              const result = await processHumanReply({
                text:
                  decoded.kind === "dismiss" ? "skip this" : decoded.value,
                source: "telegram",
                memory,
                jev: plugs.jev,
                notifier: plugs.notifier,
                ...(coder ? { coder } : {}),
                judgmentOverride: {
                  action:
                    decoded.kind === "dismiss" ? "dismiss" : "resume_coding",
                  ticketId: decoded.ticketId,
                  note:
                    decoded.kind === "answer" ? decoded.value : undefined,
                  reason: "telegram:button",
                },
              });
              log.info("telegram-inbox", "Handled button", result);
            } catch (error) {
              log.error("telegram-inbox", "Failed to process button", {
                error: error instanceof Error ? error.message : String(error),
              });
            }
            continue;
          }

          const msg = update.message;
          if (!msg || msg.from?.is_bot) continue;
          if (String(msg.chat?.id ?? "") !== allowedChat) {
            log.info("telegram-inbox", "Ignored message from other chat", {
              chatId: msg.chat?.id ?? null,
            });
            continue;
          }

          try {
            const resolved = await resolveTelegramMessageText({
              botToken: token,
              message: msg,
            });
            if (!resolved) continue;

            if (resolved.via === "voice") {
              await plugs.notifier.notify({
                title: "Heard you",
                body: `Transcript:\n${resolved.text}`,
              });
            }

            const result = await processHumanReply({
              text: resolved.text,
              source: "telegram",
              memory,
              jev: plugs.jev,
              notifier: plugs.notifier,
              ...(coder ? { coder } : {}),
            });
            log.info("telegram-inbox", "Handled reply", {
              ...result,
              via: resolved.via,
            });
          } catch (error) {
            const message =
              error instanceof Error ? error.message : String(error);
            log.error("telegram-inbox", "Failed to process reply", {
              error: message,
            });
            try {
              await plugs.notifier.notify({
                title: "Could not process that",
                body: message.slice(0, 400),
              });
            } catch {
              // ignore notify failure
            }
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!/aborted|TimeoutError|timeout/i.test(message)) {
          log.warn("telegram-inbox", "Poll loop error", { error: message });
        }
        await sleep(backoffMs);
        backoffMs = Math.min(backoffMs * 2, 60_000);
      }
    }
  })();
}

async function answerCallback(botToken: string, callbackQueryId: string) {
  try {
    await fetch(
      `https://api.telegram.org/bot${botToken}/answerCallbackQuery`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callback_query_id: callbackQueryId }),
        signal: AbortSignal.timeout(10_000),
      },
    );
  } catch {
    // Soft-fail — processing the choice still matters more.
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
