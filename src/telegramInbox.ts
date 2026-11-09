/**
 * Telegram long-poll inbox → processHumanReply.
 * Handles free-text messages and inline-button callbacks (needs_you choices).
 * Works on localhost (no public URL). Slack can call the same processor later.
 */
import path from "node:path";
import { dataRoot, getEffectiveSettings } from "./workspace.ts";
import { readJsonFileOrNull, writeJsonAtomic } from "./jsonFile.ts";
import { loadPlugs } from "./plugs.ts";
import { memory } from "./memory.ts";
import { processHumanReply } from "./processHumanReply.ts";
import { resolveCloudAgentCoder } from "./resolveCloudAgentCoder.ts";
import { setBriefThreadFocus } from "./briefThread.ts";
import { decodeChoiceCallback } from "./telegramNotifier.ts";
import { recordMessage } from "./messageJournal.ts";
import { resolveTelegramMessageText } from "./telegramVoice.ts";
import { log } from "./log.ts";
import { tryAcquireTelegramInboxLock } from "./telegramInboxLock.ts";

const OFFSET_FILE = () => path.join(dataRoot(), "telegram-offset.json");

/** Telegram getUpdates offset — missing file starts at 0; corrupt JSON fails closed. */
export async function readTelegramPollOffset(): Promise<number> {
  const data = await readJsonFileOrNull<{ offset?: number }>(OFFSET_FILE());
  if (data === null) return 0;
  return Number(data.offset) || 0;
}

async function writeOffset(offset: number) {
  await writeJsonAtomic(OFFSET_FILE(), { offset });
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

/** Only one long-poll loop per process — restarts must not stack pollers (409). */
let telegramInboxStarted = false;

/**
 * Background loop: getUpdates long poll while Telegram is the alert channel.
 */
export function startTelegramInbox(): void {
  if (telegramInboxStarted) {
    log.warn(
      "telegram-inbox",
      "Inbox already running in this process — skip duplicate start",
    );
    return;
  }
  if (!tryAcquireTelegramInboxLock()) {
    log.error(
      "telegram-inbox",
      "Not starting inbox — another live process already owns getUpdates. Kill the other agent-sdlc (or delete .data/telegram-inbox.lock if stale) or Telegram replies will 409 forever.",
    );
    return;
  }
  telegramInboxStarted = true;

  void (async () => {
    let backoffMs = 2000;
    let clearedWebhook = false;
    let conflictNotices = 0;
    for (;;) {
      try {
        const settings = await getEffectiveSettings();
        const ns = settings.notifierSettings;
        if (
          ns.kind !== "telegram" ||
          !ns.botToken.trim() ||
          !ns.chatId.trim()
        ) {
          await sleep(15_000);
          continue;
        }

        // Drop any leftover webhook so getUpdates is the sole consumer.
        if (!clearedWebhook) {
          try {
            await fetch(
              `https://api.telegram.org/bot${ns.botToken}/deleteWebhook?drop_pending_updates=false`,
              { signal: AbortSignal.timeout(8_000) },
            );
            clearedWebhook = true;
          } catch {
            /* soft — poll anyway */
          }
        }

        const offset = await readTelegramPollOffset();
        // After a 409, use a short poll to steal ownership fast; otherwise long-poll.
        const longPoll = conflictNotices === 0;
        const url = new URL(
          `https://api.telegram.org/bot${ns.botToken}/getUpdates`,
        );
        url.searchParams.set("timeout", longPoll ? "25" : "0");
        url.searchParams.set("offset", String(offset));
        url.searchParams.set(
          "allowed_updates",
          JSON.stringify(["message", "callback_query"]),
        );

        const res = await fetch(url, {
          signal: AbortSignal.timeout(longPoll ? 35_000 : 12_000),
        });
        if (!res.ok) {
          const body = (await res.text()).slice(0, 240);
          log.warn("telegram-inbox", "getUpdates failed", {
            status: res.status,
            body,
          });
          // 409 = another getUpdates client. Do NOT back off hard — keep
          // reclaiming so a dying prod poller cannot hold the token forever.
          if (res.status === 409) {
            conflictNotices += 1;
            clearedWebhook = false;
            if (conflictNotices === 1 || conflictNotices % 20 === 0) {
              log.error(
                "telegram-inbox",
                "Telegram 409 conflict — reclaiming getUpdates (stop any other agent-sdlc / prod bot poller if this keeps looping).",
                { notices: conflictNotices },
              );
            }
            await sleep(Math.min(3_000, 500 + conflictNotices * 200));
            continue;
          }
          await sleep(backoffMs);
          backoffMs = Math.min(backoffMs * 2, 60_000);
          continue;
        }
        if (conflictNotices > 0) {
          log.info("telegram-inbox", "Reclaimed Telegram getUpdates", {
            afterConflicts: conflictNotices,
          });
        }
        conflictNotices = 0;

        const data = (await res.json()) as {
          ok?: boolean;
          result?: TelegramUpdate[];
        };
        backoffMs = 2000;
        const updates = data.result ?? [];
        if (updates.length === 0) continue;

        const allowedChat = ns.chatId.trim();
        const token = ns.botToken;
        const plugs = await loadPlugs();
        let coder: Awaited<ReturnType<typeof resolveCloudAgentCoder>> | undefined;
        try {
          coder = await resolveCloudAgentCoder();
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
              await recordMessage({
                direction: "in",
                via: "button",
                text: decoded.value || decoded.kind,
                ...(decoded.ticketId ? { ticketId: decoded.ticketId } : {}),
              });
              if (decoded.kind === "type_more") {
                // No second ping — the open needs_you message already asks for a reply.
                // Just acknowledge the tap so Telegram stops the spinner.
                log.info("telegram-inbox", "Handled Type instead (no extra ping)", {
                  ticket: decoded.ticketId,
                });
                continue;
              }
              if (decoded.kind === "focus") {
                const focusId = decoded.value || decoded.ticketId;
                await setBriefThreadFocus(focusId);
                // No extra ping — the tap already chose the ticket; next message is the ask.
                log.info("telegram-inbox", "Handled desk focus (no extra ping)", {
                  ticket: focusId,
                });
                continue;
              }
              const result = await processHumanReply({
                text:
                  decoded.kind === "dismiss" ? "skip this" : decoded.value,
                source: "telegram",
                memory,
                judge: plugs.judge,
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

            await recordMessage({
              direction: "in",
              via: resolved.via,
              text: resolved.text,
            });

            if (resolved.via === "voice") {
              log.info("telegram-inbox", "Voice transcript ready", {
                preview: resolved.text.slice(0, 120),
              });
            }

            const { handleProposalReply } = await import("./proposalReply.ts");
            const decision = await handleProposalReply({
              text: resolved.text,
              notify: plugs.notifier,
            });
            if (decision.handled) {
              log.info("telegram-inbox", "Handled improvement reply");
              continue;
            }

            const result = await processHumanReply({
              text: resolved.text,
              source: "telegram",
              memory,
              judge: plugs.judge,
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
              const { buildDeskAckNotify } = await import("./operatorNotify.ts");
              const archived = /agent_archived|agent is archived/i.test(message);
              const ping = buildDeskAckNotify({
                kind: archived ? "Starting fresh" : "Couldn't process",
                lead: archived
                  ? "That Cloud Agent was archived, so I couldn't continue it. Say retry and I'll start a new one on the ticket."
                  : "Something failed while handling that message. Say it again in one short line.",
                next: archived
                  ? "Retry starts a new agent — the old one is gone."
                  : "Or tap a button on the open needs_you.",
              });
              await plugs.notifier.notify({
                title: ping.title,
                body: ping.body,
                bodyIsHtml: true,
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
