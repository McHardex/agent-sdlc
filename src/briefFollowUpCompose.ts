/**
 * Manager-authored prose for brief follow-up.
 */
import type { LastBriefItem } from "./lastBrief.ts";
import { bold, blocks, bullet, esc, labeledUrl } from "./telegramFormat.ts";

export function composeBriefAnswer(input: {
  humanText: string;
  item: LastBriefItem;
}): string {
  const lines: string[] = [
    `You asked about ${input.item.ticketId}:`,
    `“${input.humanText.trim()}”`,
    "",
  ];

  const meta: string[] = [`Status: ${input.item.status}`];
  if (input.item.priority) meta.push(`Priority: ${input.item.priority}`);
  if (input.item.section) meta.push(`Brief section: ${input.item.section}`);
  if (input.item.rank != null) meta.push(`Rank: #${input.item.rank}`);
  lines.push(meta.join(" · "));

  if (input.item.summary?.trim()) {
    lines.push("", input.item.summary.trim());
  }
  if (input.item.blurb?.trim()) {
    lines.push("", input.item.blurb.trim());
  }

  const links: string[] = [];
  if (input.item.prUrl) links.push(`PR: ${input.item.prUrl}`);
  if (input.item.issueUrl) links.push(`Issue: ${input.item.issueUrl}`);
  if (links.length) {
    lines.push("", ...links);
  }

  lines.push(
    "",
    "That’s what the last briefing had on file — open the PR/issue for the full diff.",
    "To keep coding on it, say so in chat (e.g. “keep working on GH-30 — add tests”).",
  );
  return lines.join("\n");
}

/**
 * Turn a plain brief answer into scannable Telegram HTML.
 * Keeps blank lines; bolds short section headers; linkifies URLs.
 */
export function formatBriefReplyHtml(plain: string): string {
  const paragraphs = plain
    .replace(/\r\n/g, "\n")
    .trim()
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const htmlParts = paragraphs.map((para) => {
    const lines = para.split("\n").map((line) => line.trimEnd());
    const first = lines[0] ?? "";
    const isHeader =
      /^GH-\d+\s*[—–-]/i.test(first) ||
      /^(what it is|what happened|status|next|summary|overview|links|you asked)\b/i.test(
        first,
      );

    const bodyLines = isHeader ? lines.slice(1) : lines;
    const rendered = bodyLines
      .map((line) => {
        if (!line.trim()) return "";
        if (/^[-•*]\s+/.test(line)) {
          return bullet(linkifyLine(line.replace(/^[-•*]\s+/, "")));
        }
        return linkifyLine(line);
      })
      .filter(Boolean)
      .join("\n");

    if (isHeader) {
      return blocks(bold(first), rendered || null);
    }
    return rendered;
  });

  return htmlParts.filter(Boolean).join("\n\n");
}

function linkifyLine(line: string): string {
  const parts: string[] = [];
  const re = /https?:\/\/[^\s<]+/gi;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    if (m.index > last) parts.push(esc(line.slice(last, m.index)));
    parts.push(labeledUrl(m[0]!));
    last = m.index + m[0]!.length;
  }
  if (last < line.length) parts.push(esc(line.slice(last)));
  return parts.join("");
}

export function composeBriefClarify(input: {
  humanText: string;
  items: LastBriefItem[];
}): string {
  const preview = input.items.slice(0, 12).map((item) => {
    const rank = item.rank != null ? `#${item.rank} ` : "";
    const sum = item.summary ? ` — ${item.summary}` : "";
    return `• ${rank}${item.ticketId} (${item.section})${sum}`;
  });
  return [
    "Which brief item is this about?",
    `You said: “${input.humanText.trim()}”`,
    "",
    "Mention a ticket id (e.g. GH-30), a PR number, or an item number from the brief:",
    "",
    ...preview,
    input.items.length > 12 ? `• …and ${input.items.length - 12} more` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function composeBriefClarifyHtml(input: {
  humanText: string;
  items: LastBriefItem[];
}): string {
  return formatBriefReplyHtml(composeBriefClarify(input));
}

export function composeBriefContinueAck(input: {
  ticketId: string;
  instruction: string;
  prUrl?: string;
}): string {
  return [
    `Got it — continuing on ${input.ticketId}.`,
    "",
    input.instruction.trim(),
    input.prUrl ? `\n${input.prUrl}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function composeBriefContinueAckHtml(input: {
  ticketId: string;
  instruction: string;
  prUrl?: string;
  agentUrl?: string;
}): string {
  return blocks(
    bold(`Continuing on ${input.ticketId}`),
    esc(input.instruction.trim()),
    input.agentUrl ? labeledUrl(input.agentUrl) : null,
    input.prUrl ? labeledUrl(input.prUrl) : null,
  );
}

export function composeBriefDismissAck(ticketId: string): string {
  return `Understood — leaving ${ticketId} alone for now. Say if you want it back on the board.`;
}
