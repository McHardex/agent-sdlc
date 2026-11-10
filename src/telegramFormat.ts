/**
 * Telegram HTML helpers (parse_mode=HTML).
 * No custom colors in Telegram — use bold section headers, code, links, blockquotes.
 * Callers must escape all untrusted text via `esc` before embedding.
 */

export function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function bold(s: string): string {
  return `<b>${esc(s)}</b>`;
}

export function italic(s: string): string {
  return `<i>${esc(s)}</i>`;
}

export function code(s: string): string {
  return `<code>${esc(s)}</code>`;
}

export function link(label: string, url: string): string {
  const href = url.replace(/"/g, "%22");
  return `<a href="${href}">${esc(label)}</a>`;
}

/** Section label on its own line (bold). */
export function section(title: string): string {
  return bold(title);
}

/**
 * Label + content with breathing room Telegram actually renders.
 * Prefer this over nesting `blocks(section(), quote())`.
 */
export function labeled(title: string, contentHtml: string): string {
  const body = contentHtml.trim();
  if (!body) return bold(title);
  return `${bold(title)}\n${body}`;
}

/** One bullet line; `text` may already contain HTML spans (code/link). */
export function bullet(text: string): string {
  return `• ${text}`;
}

export function quote(s: string): string {
  return `<blockquote>${esc(s)}</blockquote>`;
}

/**
 * Join non-empty blocks with a blank line between them.
 * Collapses accidental multi-blank runs so phones stay scannable, not sparse-or-cramped.
 */
export function blocks(...parts: Array<string | false | null | undefined>): string {
  return parts
    .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
    .map((p) => p.replace(/\n{3,}/g, "\n\n").trim())
    .join("\n\n");
}

/** Blank line between tight `•` rows so a list can be read on a phone. */
export function openListSpacing(html: string): string {
  return html.replace(/([^\n])\n(• )/g, "$1\n\n$2");
}

/** Soft cap for a single Telegram message body (leave room for title). */
export const TELEGRAM_BODY_SOFT_MAX = 2800;

/**
 * Derive a short human label for any URL (PR, issue, host/path, …).
 * Pattern-based — not call-site if/else for each product surface.
 */
export function linkLabelForUrl(url: string): string {
  const u = url.trim();
  const pr = u.match(/\/pull\/(\d+)(?:\/|$|\?|#)/i);
  if (pr) return `PR #${pr[1]}`;
  const issue = u.match(/\/issues\/(\d+)(?:\/|$|\?|#)/i);
  if (issue) return `Issue #${issue[1]}`;
  // Cursor Cloud Agents UI — keep the same clean label shape as PR / Issue.
  if (
    /cursor\.com\/(?:agents|background-agent)/i.test(u) ||
    /cursor\.com\/.*[?&](?:bcId|agentId)=/i.test(u)
  ) {
    return "Cloud coding agent";
  }
  try {
    const parsed = new URL(u);
    const host = parsed.hostname.replace(/^www\./, "");
    const path = parsed.pathname.replace(/\/$/, "");
    if (!path || path === "/") return host;
    const short = path.length > 36 ? `${path.slice(0, 35)}…` : path;
    return `${host}${short}`;
  } catch {
    return u.length > 48 ? `${u.slice(0, 47)}…` : u;
  }
}

/** Always render an http(s) URL as a labeled Telegram link. */
export function labeledUrl(urlOrText: string): string {
  const u = urlOrText.trim();
  if (/^https?:\/\//i.test(u)) {
    return link(linkLabelForUrl(u), u);
  }
  return esc(urlOrText);
}

/** @deprecated Prefer labeledUrl — same behavior. */
export function maybePrLink(urlOrText: string): string {
  return labeledUrl(urlOrText);
}

/**
 * Truncate Telegram HTML without leaving broken tags (Telegram rejects those).
 * Prefer cutting on a blank line; then close any still-open inline tags.
 */
export function truncateTelegramHtml(html: string, max: number): string {
  if (html.length <= max) return html;
  let cut = html.slice(0, Math.max(0, max - 4));
  const breakAt = Math.max(cut.lastIndexOf("\n\n"), cut.lastIndexOf("\n"));
  if (breakAt > max * 0.4) cut = cut.slice(0, breakAt);
  cut = cut.replace(/<[^>]*$/, "");
  for (const tag of ["a", "b", "i", "code", "pre", "blockquote"]) {
    const opens = (cut.match(new RegExp(`<${tag}\\b`, "gi")) ?? []).length;
    const closes = (cut.match(new RegExp(`</${tag}>`, "gi")) ?? []).length;
    for (let i = 0; i < opens - closes; i++) cut += `</${tag}>`;
  }
  return `${cut.trimEnd()}\n\n…`;
}

/**
 * Split long HTML on blank lines (card boundaries) so Telegram can send
 * multiple messages instead of silently dropping the tail.
 */
export function chunkTelegramHtml(html: string, max: number): string[] {
  const trimmed = html.trim();
  if (trimmed.length <= max) return [trimmed];

  const parts = trimmed.split("\n\n");
  const chunks: string[] = [];
  let current = "";

  const push = (block: string) => {
    if (!block.trim()) return;
    chunks.push(block.trim());
  };

  for (const part of parts) {
    const candidate = current ? `${current}\n\n${part}` : part;
    if (candidate.length <= max) {
      current = candidate;
      continue;
    }
    push(current);
    if (part.length <= max) {
      current = part;
      continue;
    }
    // Single oversized card — hard-split safely, then continue.
    push(truncateTelegramHtml(part, max).replace(/\n\n…$/, ""));
    current = "";
  }
  push(current);
  return chunks.length > 0 ? chunks : [truncateTelegramHtml(trimmed, max)];
}

/** For console / Slack — drop Telegram HTML tags. */
export function htmlToPlain(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/blockquote>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
