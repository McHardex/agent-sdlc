/**
 * Manager-authored prose for brief follow-up.
 */
import type { LastBriefItem } from "./lastBrief.ts";
import {
  bold,
  blocks,
  code,
  esc,
  labeled,
  labeledUrl,
} from "./telegramFormat.ts";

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

const DESK_SECTION_HEADER =
  /^(do|note|what it is|what happened|what you should do|status|next|summary|overview|links|you asked|answer|context|still open|started|skipped|blocked|intake|pickup|retry)\b/i;

function firstSentence(s: string, max = 160): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (!t) return t;
  const m = t.match(/^(.+?[.!?])(\s|$)/);
  const one = (m?.[1] || t).trim();
  return one.length <= max
    ? one
    : `${one.slice(0, max).replace(/\s+\S*$/, "").trimEnd()}…`;
}

/**
 * Action-first desk copy. Drops Status. Collapses Answer/Next → Note/Do.
 * Unlabeled walls become a single Do line.
 */
export function ensureDeskReplyStructure(plain: string): string {
  const t = plain.replace(/\r\n/g, "\n").trim();
  if (!t) return t;

  const sections = new Map<string, string>();
  let cur: string | undefined;
  let buf: string[] = [];
  const flush = () => {
    if (!cur) return;
    const body = buf.join(" ").replace(/\s+/g, " ").trim();
    if (body) sections.set(cur, body);
    cur = undefined;
    buf = [];
  };
  for (const line of t.split("\n")) {
    const s = line.trim();
    if (s.length > 0 && s.length < 48 && DESK_SECTION_HEADER.test(s) && !/[.!?].+\w/.test(s)) {
      flush();
      cur = s.replace(/:$/, "").toLowerCase();
      continue;
    }
    if (cur) buf.push(s);
  }
  flush();

  // Natural chat: leave unlabeled prose alone, including a multi-line list.
  // A single long paragraph still opens with its first sentence.
  if (sections.size === 0) {
    const contentLines = t.split("\n").filter((line) => line.trim());
    if (contentLines.length > 1 || t.length <= 400) return t;
    return firstSentence(t, 280);
  }

  const doText =
    sections.get("do") ||
    sections.get("next") ||
    sections.get("still open") ||
    sections.get("what you should do") ||
    "";
  const noteText =
    sections.get("note") ||
    sections.get("answer") ||
    sections.get("context") ||
    sections.get("what happened") ||
    "";
  // Collapse legacy labeled walls into natural prose (Status dropped).

  const doLine = doText ? firstSentence(doText, 140) : "";
  const noteLine = noteText ? firstSentence(noteText, 140) : "";
  if (doLine && noteLine && noteLine !== doLine) {
    return `${noteLine}\n\n${doLine}`;
  }
  return doLine || noteLine || firstSentence(t, 280);
}

function isDeskHeaderLine(line: string): boolean {
  const t = line.trim();
  if (!t || t.length >= 48) return false;
  if (/^GH-\d+\s*[—–-]/i.test(t)) return true;
  // Header alone on the line — not a sentence that starts with "Status …"
  if (DESK_SECTION_HEADER.test(t) && !/[.!?].+\w/.test(t)) return true;
  return false;
}

function isSoftHeader(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 48 || !t.endsWith(":")) return false;
  if (/^[-•*]/.test(t)) return false;
  return !/[.!?]/.test(t.slice(0, -1));
}

/** `• 03:00 UTC (0 3 * * *) — Nightly health check` → a phone card. */
function renderBulletLine(line: string): string {
  let text = line.replace(/^[-•*]\s+/, "").trim();
  if (/^https?:\/\//i.test(text)) return linkifyLine(text);
  let cron = "";
  const cronMatch = text.match(/\(([^)]+)\)/);
  if (
    cronMatch &&
    /[\d*]/.test(cronMatch[1]!) &&
    /\s/.test(cronMatch[1]!)
  ) {
    cron = cronMatch[1]!.trim();
    text = text.replace(cronMatch[0], "").replace(/\s{2,}/g, " ").trim();
  }
  const split = text.match(/^(.+?)\s+[—–-]\s+([\s\S]+)$/);
  const rawLead = (split?.[1] ?? text).trim();
  const lead = rawLead
    ? rawLead.charAt(0).toUpperCase() + rawLead.slice(1)
    : "";
  const detail = split?.[2]?.trim() ?? "";
  const inner = [
    lead ? bold(lead) : "",
    detail ? linkifyLine(detail) : "",
    cron ? code(cron) : "",
  ]
    .filter(Boolean)
    .join("\n");
  return `<blockquote>${inner}</blockquote>`;
}

function renderDeskBodyLines(lines: string[]): string {
  const out: string[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    if (isSoftHeader(t)) {
      out.push(bold(t.slice(0, -1).trim()));
      continue;
    }
    if (/^[-•*]\s+/.test(t)) {
      out.push(renderBulletLine(t));
      continue;
    }
    out.push(linkifyLine(t));
  }
  return out.join("\n\n");
}

/**
 * Turn a plain brief answer into scannable Telegram HTML.
 * Line-based section headers (Answer / Status / Next) — works even without blank lines.
 */
export function formatBriefReplyHtml(plain: string): string {
  const structured = ensureDeskReplyStructure(plain);
  const lines = structured.split("\n").map((l) => l.trimEnd());
  const sections: Array<{ title?: string; body: string[] }> = [];
  let cur: { title?: string; body: string[] } = { body: [] };

  const flush = () => {
    if (cur.title || cur.body.some((l) => l.trim())) {
      sections.push(cur);
    }
    cur = { body: [] };
  };

  for (const line of lines) {
    if (isDeskHeaderLine(line)) {
      flush();
      cur = { title: line.trim().replace(/:$/, ""), body: [] };
      continue;
    }
    cur.body.push(line);
  }
  flush();

  return sections
    .map((sec) => {
      const rendered = renderDeskBodyLines(sec.body);
      if (sec.title) {
        return rendered ? labeled(sec.title, rendered) : bold(sec.title);
      }
      return rendered;
    })
    .filter(Boolean)
    .join("\n\n");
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
