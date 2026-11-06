/** Console NotifierPort — default when notifier kind is console or credentials missing. */
import type { NotifierPort } from "./ports.ts";
import { log } from "./log.ts";
import { htmlToPlain } from "./telegramFormat.ts";

/** Make https URLs clickable in terminals that support OSC 8 (Cursor/VS Code, iTerm, …). */
function withClickableUrls(text: string): string {
  return text.replace(/https?:\/\/[^\s)]+/g, (url) => {
    return `\u001b]8;;${url}\u0007${url}\u001b]8;;\u0007`;
  });
}

export const notifier: NotifierPort = {
  async notify({ title, body, bodyIsHtml }) {
    const plain = bodyIsHtml ? htmlToPlain(body) : body;
    log.info("notify", "Alert (console)", {
      title,
      preview: plain.slice(0, 200),
    });
    console.log(`\nNOTIFY → ${title}`);
    // URLs on their own line so terminals can turn them into links.
    for (const line of plain.split("\n")) {
      console.log(withClickableUrls(line));
    }
    console.log("");
  },
};
