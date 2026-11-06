/**
 * One config surface for the NotifierPort plug.
 * Env: NOTIFIER + NOTIFIER_BOT_TOKEN / NOTIFIER_CHAT_ID / NOTIFIER_WEBHOOK_URL.
 * Workspace stores the same shape under `notifierSettings`.
 */
export type NotifierKind = "console" | "telegram" | "slack" | "webhook";

export type NotifierSettings = {
  kind: NotifierKind;
  /** Telegram bot token (kind=telegram). */
  botToken: string;
  /** Telegram chat id (kind=telegram). */
  chatId: string;
  /** Slack incoming webhook or generic notify URL (kind=slack | webhook). */
  webhookUrl: string;
};

export function emptyNotifierSettings(
  partial?: Partial<NotifierSettings>,
): NotifierSettings {
  return {
    kind: partial?.kind ?? "console",
    botToken: partial?.botToken?.trim() ?? "",
    chatId: partial?.chatId?.trim() ?? "",
    webhookUrl: partial?.webhookUrl?.trim() ?? "",
  };
}

export function parseNotifierKind(raw: unknown): NotifierKind | null {
  const k = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (k === "console" || k === "telegram" || k === "slack" || k === "webhook") {
    return k;
  }
  return null;
}

/** Deploy defaults from env (NOTIFIER_*). */
export function notifierSettingsFromEnv(): NotifierSettings {
  const kind = parseNotifierKind(process.env.NOTIFIER) ?? "console";
  return emptyNotifierSettings({
    kind,
    botToken: process.env.NOTIFIER_BOT_TOKEN?.trim() || "",
    chatId: process.env.NOTIFIER_CHAT_ID?.trim() || "",
    webhookUrl: process.env.NOTIFIER_WEBHOOK_URL?.trim() || "",
  });
}

/**
 * Workspace overrides on top of env: kind from workspace;
 * credentials prefer non-empty workspace fields, else env.
 */
export function mergeNotifierSettings(
  workspace: NotifierSettings,
  env: NotifierSettings = notifierSettingsFromEnv(),
): NotifierSettings {
  return emptyNotifierSettings({
    kind: workspace.kind || env.kind || "console",
    botToken: workspace.botToken.trim() || env.botToken,
    chatId: workspace.chatId.trim() || env.chatId,
    webhookUrl: workspace.webhookUrl.trim() || env.webhookUrl,
  });
}

export function notifierConfigured(settings: NotifierSettings): boolean {
  if (settings.kind === "telegram") {
    return Boolean(settings.botToken.trim() && settings.chatId.trim());
  }
  if (settings.kind === "slack" || settings.kind === "webhook") {
    return Boolean(settings.webhookUrl.trim());
  }
  return true;
}
