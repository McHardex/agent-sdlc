/**
 * Notifier adapters — hermetic (no network).
 */
import { describe, expect, it } from "vitest";
import { createTelegramNotifier } from "../src/telegramNotifier.ts";
import { createSlackNotifier } from "../src/slackNotifier.ts";

describe("createTelegramNotifier", () => {
  it("POSTs HTML sendMessage and soft-fails on HTTP errors", async () => {
    const posts: string[] = [];
    const notifier = createTelegramNotifier({
      botToken: "tok",
      chatId: "42",
      fetchImpl: async (_url, init) => {
        posts.push(String(init?.body ?? ""));
        return new Response("nope", { status: 500 });
      },
    });
    await expect(
      notifier.notify({ title: "Hi <you>", body: "line & more" }),
    ).resolves.toBeUndefined();
    expect(posts).toHaveLength(1);
    const body = JSON.parse(posts[0]!) as {
      chat_id: string;
      text: string;
      parse_mode: string;
    };
    expect(body.chat_id).toBe("42");
    expect(body.parse_mode).toBe("HTML");
    expect(body.text).toContain("<b>Hi &lt;you&gt;</b>");
    expect(body.text).toContain("line &amp; more");
  });

  it("attaches inline keyboard when choices + ticketId are set", async () => {
    const posts: string[] = [];
    const notifier = createTelegramNotifier({
      botToken: "tok",
      chatId: "42",
      fetchImpl: async (_url, init) => {
        posts.push(String(init?.body ?? ""));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });
    await notifier.notify({
      title: "Decide",
      body: "blue or green?",
      ticketId: "GH-1",
      choices: [
        { label: "blue", value: "blue", kind: "answer" },
        { label: "Skip", value: "skip", kind: "dismiss" },
      ],
    });
    const body = JSON.parse(posts[0]!) as {
      reply_markup?: {
        inline_keyboard: Array<Array<{ text: string; callback_data: string }>>;
      };
    };
    const rows = body.reply_markup?.inline_keyboard ?? [];
    // Answers and controls are separate rows (Skip / Type instead… on the control row).
    expect(rows[0]?.map((b) => b.text)).toEqual(["blue"]);
    expect(rows[0]?.[0]?.callback_data).toBe("a:GH-1:blue");
    expect(rows[1]?.map((b) => b.text)).toEqual(["Skip"]);
    expect(rows[1]?.[0]?.callback_data).toBe("d:GH-1:skip");
  });
});


describe("createSlackNotifier", () => {
  it("POSTs Slack JSON", async () => {
    let body = "";
    const notifier = createSlackNotifier({
      webhookUrl: "https://hooks.slack.com/services/T/B/X",
      fetchImpl: async (_url, init) => {
        body = String(init?.body ?? "");
        return new Response("ok", { status: 200 });
      },
    });
    await notifier.notify({ title: "Ready", body: "https://example.com/pr/1" });
    const payload = JSON.parse(body) as { text: string };
    expect(payload.text).toContain("Ready");
    expect(payload.text).toContain("example.com");
  });
});
