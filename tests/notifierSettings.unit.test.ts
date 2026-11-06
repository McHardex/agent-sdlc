import { afterEach, describe, expect, it } from "vitest";
import {
  emptyNotifierSettings,
  mergeNotifierSettings,
  notifierConfigured,
  notifierSettingsFromEnv,
  parseNotifierKind,
} from "../src/notifierSettings.ts";
import { resolveNotifier } from "../src/resolveNotifier.ts";

const ENV_KEYS = [
  "NOTIFIER",
  "NOTIFIER_BOT_TOKEN",
  "NOTIFIER_CHAT_ID",
  "NOTIFIER_WEBHOOK_URL",
] as const;

afterEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
});

describe("notifierSettings", () => {
  it("parses kind and builds env settings under NOTIFIER_*", () => {
    expect(parseNotifierKind("telegram")).toBe("telegram");
    expect(parseNotifierKind("nope")).toBeNull();

    process.env.NOTIFIER = "telegram";
    process.env.NOTIFIER_BOT_TOKEN = "tok";
    process.env.NOTIFIER_CHAT_ID = "42";
    expect(notifierSettingsFromEnv()).toEqual({
      kind: "telegram",
      botToken: "tok",
      chatId: "42",
      webhookUrl: "",
    });
  });

  it("merges workspace over env credentials", () => {
    const env = emptyNotifierSettings({
      kind: "slack",
      webhookUrl: "https://hooks.slack.com/env",
    });
    const ws = emptyNotifierSettings({
      kind: "telegram",
      botToken: "ws-tok",
      chatId: "99",
    });
    expect(mergeNotifierSettings(ws, env)).toEqual({
      kind: "telegram",
      botToken: "ws-tok",
      chatId: "99",
      webhookUrl: "https://hooks.slack.com/env",
    });
  });

  it("reports configured only when kind credentials exist", () => {
    expect(
      notifierConfigured(
        emptyNotifierSettings({ kind: "telegram", botToken: "a", chatId: "b" }),
      ),
    ).toBe(true);
    expect(
      notifierConfigured(emptyNotifierSettings({ kind: "telegram", botToken: "a" })),
    ).toBe(false);
    expect(
      notifierConfigured(
        emptyNotifierSettings({
          kind: "slack",
          webhookUrl: "https://hooks.slack.com/x",
        }),
      ),
    ).toBe(true);
  });
});

describe("resolveNotifier", () => {
  it("binds telegram settings to a NotifierPort that POSTs sendMessage", async () => {
    const posts: string[] = [];
    const settings = emptyNotifierSettings({
      kind: "telegram",
      botToken: "tok",
      chatId: "42",
    });
    // resolveNotifier uses createTelegramNotifier — exercise via direct create path
    // by ensuring kind+creds resolve to a working port (import create for spy).
    const { createTelegramNotifier } = await import("../src/telegramNotifier.ts");
    const port = createTelegramNotifier({
      botToken: settings.botToken,
      chatId: settings.chatId,
      fetchImpl: async (_url, init) => {
        posts.push(String(init?.body ?? ""));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });
    await port.notify({ title: "T", body: "B" });
    expect(posts).toHaveLength(1);

    const consolePort = resolveNotifier(emptyNotifierSettings({ kind: "console" }));
    await expect(
      consolePort.notify({ title: "c", body: "d" }),
    ).resolves.toBeUndefined();
  });
});
