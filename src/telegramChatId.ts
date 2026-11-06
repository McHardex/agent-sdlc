/**
 * One-shot helper: print chat ids after you message your bot.
 *   NOTIFIER_BOT_TOKEN=... npx tsx src/telegramChatId.ts
 */
import "dotenv/config";

const token = process.env.NOTIFIER_BOT_TOKEN?.trim();
if (!token) {
  console.error("Set NOTIFIER_BOT_TOKEN first (from @BotFather).");
  process.exit(1);
}

const res = await fetch(
  `https://api.telegram.org/bot${token}/getUpdates`,
);
const data = (await res.json()) as {
  ok?: boolean;
  result?: Array<{
    message?: {
      chat?: { id?: number; type?: string; title?: string; username?: string };
      text?: string;
    };
  }>;
  description?: string;
};

if (!data.ok) {
  console.error("getUpdates failed:", data.description ?? data);
  process.exit(1);
}

const seen = new Map<string, string>();
for (const update of data.result ?? []) {
  const chat = update.message?.chat;
  if (!chat?.id) continue;
  const label = [chat.type, chat.username || chat.title || ""].filter(Boolean).join(" ");
  seen.set(String(chat.id), label);
}

if (seen.size === 0) {
  console.log(
    "No chats yet. Open Telegram, find your bot, tap Start / send any message, then run this again.",
  );
  process.exit(0);
}

console.log("Chat ids (put one in NOTIFIER_CHAT_ID or the operator UI):\n");
for (const [id, label] of seen) {
  console.log(`  ${id}  ${label}`);
}
