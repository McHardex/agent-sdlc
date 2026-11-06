/**
 * Bind NotifierSettings → NotifierPort (adapters behind the port).
 * Same shape as Judge: port stays; create* adapters are chosen here.
 */
import type { NotifierPort } from "./ports.ts";
import { notifier as consoleNotifier } from "./notifier.ts";
import { createTelegramNotifier } from "./telegramNotifier.ts";
import { createSlackNotifier } from "./slackNotifier.ts";
import { createWebhookNotifier } from "./webhookNotifier.ts";
import type { NotifierSettings } from "./notifierSettings.ts";
import { log } from "./log.ts";

function fallbackConsole(
  settings: NotifierSettings,
  reason: string,
): NotifierPort {
  log.warn("notifier", "Falling back to console alerts", {
    requestedKind: settings.kind,
    reason,
  });
  return consoleNotifier;
}

export function resolveNotifier(settings: NotifierSettings): NotifierPort {
  if (settings.kind === "telegram") {
    if (settings.botToken.trim() && settings.chatId.trim()) {
      return createTelegramNotifier({
        botToken: settings.botToken,
        chatId: settings.chatId,
      });
    }
    return fallbackConsole(
      settings,
      "NOTIFIER=telegram but NOTIFIER_BOT_TOKEN or NOTIFIER_CHAT_ID is missing",
    );
  }
  if (settings.kind === "slack") {
    if (settings.webhookUrl.trim()) {
      return createSlackNotifier({ webhookUrl: settings.webhookUrl });
    }
    return fallbackConsole(
      settings,
      "NOTIFIER=slack but NOTIFIER_WEBHOOK_URL is missing",
    );
  }
  if (settings.kind === "webhook") {
    if (settings.webhookUrl.trim()) {
      return createWebhookNotifier({ url: settings.webhookUrl });
    }
    return fallbackConsole(
      settings,
      "NOTIFIER=webhook but NOTIFIER_WEBHOOK_URL is missing",
    );
  }
  return consoleNotifier;
}
