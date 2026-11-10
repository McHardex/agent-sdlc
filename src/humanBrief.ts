/**
 * Human-actionable briefing cards — clear hierarchy, complete summaries, spend blocks.
 * Telegram has no font-size control: title = bold, summary = blockquote (quieter).
 */
import { getSpendBreakdown } from "./budget.ts";
import { resolveCloudAgentUrl } from "./cloudAgentUrl.ts";
import type { JobRecord, Priority } from "./ports.ts";
import { githubIssueNumber } from "./githubIssueComment.ts";
import { parseGithubTicketId } from "./githubTicketId.ts";
import { parseOwnerRepo } from "./githubTracker.ts";
import {
  bold,
  bullet,
  code,
  esc,
  labeledUrl,
  link,
  linkLabelForUrl,
  quote,
  section,
} from "./telegramFormat.ts";

export type BriefLink = { label: string; url: string };

const PRIORITY_RANK: Record<Priority, number> = { P0: 0, P1: 1, P2: 2 };

/** First useful line of a ticket / grill ask — title skim. */
const STRUCTURAL_HEADING =
  /^(grill|human answer|ask human|goal|scope|acceptance|preference|background|context|notes|description|details?|overview|summary|phase\b|layer\b)\b/i;

export function shortSummary(text: string, max = 90): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const topH1 = lines[0]?.match(/^#\s+(.+)/);
  if (topH1?.[1] && !STRUCTURAL_HEADING.test(topH1[1])) {
    return softClip(topH1[1], max);
  }

  // Prefer a real title line before any markdown heading (avoids "Goal" / "Phase 1").
  for (const line of lines.slice(0, 8)) {
    if (/^#+\s/.test(line)) continue;
    if (/^https?:\/\//i.test(line)) continue;
    if (/^---+$/.test(line)) continue;
    const cleaned = line
      .replace(
        /^(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#\d+|GH-\d+|[A-Z][A-Z0-9]+-\d+)\s*:\s*/i,
        "",
      )
      .trim();
    if (cleaned.length >= 8) return softClip(cleaned, max);
  }

  for (const line of lines.slice(0, 12)) {
    const heading = line.match(/^#+\s+(.+)/);
    if (heading?.[1] && !STRUCTURAL_HEADING.test(heading[1])) {
      return softClip(heading[1], max);
    }
  }

  for (const line of lines) {
    if (/^##\s*(grill|human answer|ask human)\b/i.test(line)) continue;
    if (/^https?:\/\//i.test(line)) continue;
    return softClip(line.replace(/^#+\s*/, ""), max);
  }

  return softClip(text.replace(/\s+/g, " ").trim(), max);
}

/** Soft clip titles only — prefer word boundary, never mid-word when avoidable. */
function softClip(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const at = cut.lastIndexOf(" ");
  return (at > max * 0.5 ? cut.slice(0, at) : cut).trimEnd();
}

function cleanProse(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\r/g, "");
}

function isNoiseLine(line: string): boolean {
  if (!line) return true;
  if (/^#+\s/.test(line)) return true;
  if (/^fixes\s+#\d+/i.test(line)) return true;
  if (/^- \[[ x]\]/i.test(line)) return true;
  if (/^\[[ x]\]/i.test(line)) return true;
  if (/^---+$/.test(line)) return true;
  if (/^>\s*/.test(line)) return true;
  if (/^low risk\b/i.test(line)) return true;
  if (/^documentation-only\b/i.test(line)) return true;
  if (/^reviewed by\b/i.test(line)) return true;
  if (/^ticket:\s*/i.test(line)) return true;
  if (/^before:\s*/i.test(line)) return true;
  if (/^after:\s*/i.test(line)) return true;
  if (/^do human:/i.test(line)) return true;
  if (/^clear\b/i.test(line) && line.length < 80) return true;
  if (/^https?:\/\//i.test(line) && line.length < 80) return true;
  if (/^what's the one product decision/i.test(line)) return true;
  if (/^prefer one clear product decision/i.test(line)) return true;
  if (/figma mcp/i.test(line)) return true;
  return false;
}

function proseLines(text: string): string[] {
  const out: string[] = [];
  for (const raw of cleanProse(text).split("\n")) {
    const line = raw.trim().replace(/^[-*]\s+/, "");
    // Stop once PR template / verification / grill leftovers begin.
    if (/^ticket:\s*/i.test(line) || /^agent verification/i.test(line)) break;
    if (isNoiseLine(line)) continue;
    out.push(line);
  }
  return out;
}

/** Bullet lines under a ### Changes heading — used to finish incomplete openers. */
function extractChangeBullets(text: string): string[] {
  const cleaned = cleanProse(text);
  const match = cleaned.match(
    /#{2,3}\s*Changes\b([\s\S]*?)(?=\n#{2,3}\s|\nAgent verification\b|$)/i,
  );
  if (!match?.[1]) return [];
  return match[1]
    .split("\n")
    .map((line) =>
      line
        .trim()
        .replace(/^[-*]\s+/, "")
        // Drop leading path/module labels: `src/foo.ts —` or src/foo.ts —
        .replace(/^`?[\w./${}-]+`?\s*[—–-]\s*/, "")
        .trim(),
    )
    .filter((line) => line.length >= 24 && !isNoiseLine(line))
    .slice(0, 3);
}

/** True when a "sentence" trails off (e.g. ends on "how should we."). */
export function looksIncomplete(sentence: string): boolean {
  const t = sentence.replace(/[.!?]+$/g, "").trim();
  if (!t) return true;
  if (
    /\b(we|the|a|an|to|for|of|and|or|how|what|which|that|this|matched|because|still)\s*$/i.test(
      t,
    )
  ) {
    return true;
  }
  // Hanging backtick-stripped fragments / unfinished clauses
  if (/\b(how should we|what happens if|do not)\s*$/i.test(t)) return true;
  return false;
}

/** Cut an incomplete opener back to the last finished clause. */
function salvageOpener(sentence: string): string | undefined {
  if (!looksIncomplete(sentence)) return sentence;
  const raw = sentence.replace(/[.!?]+$/g, "").trim();
  const markers = [
    raw.lastIndexOf(") and "),
    raw.lastIndexOf("), and "),
    raw.lastIndexOf(", and could "),
    raw.lastIndexOf(" because "),
  ];
  const at = Math.max(...markers);
  if (at < 40) return undefined;
  let out = raw.slice(0, at).trim();
  if (out.endsWith(")")) return `${out}.`;
  out = out.replace(/[,;:\s]+$/g, "").trim();
  return out ? `${out}.` : undefined;
}

/** Finish a prose block on a natural boundary — never mid-word, never "…". */
function finishProse(s: string, maxChars: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (!t) return "";
  if (t.length <= maxChars) {
    const closed = t.replace(/[:;,\s]+$/g, "").trim();
    return /[.!?]$/.test(closed) ? closed : `${closed}.`;
  }
  const window = t.slice(0, maxChars);
  const candidates = [
    window.lastIndexOf(". "),
    window.lastIndexOf("! "),
    window.lastIndexOf("? "),
    window.lastIndexOf("; "),
    window.lastIndexOf(")."),
    window.lastIndexOf(") "),
    window.lastIndexOf(" — "),
  ];
  const at = Math.max(...candidates);
  if (at > maxChars * 0.3) {
    let end = at + 1;
    if (window[at] === ")") end = at + 1;
    if (window[at] === "." || window[at] === "!" || window[at] === "?") {
      end = at + 1;
    }
    if (window.slice(at, at + 2) === ". ") end = at + 1;
    if (window.slice(at, at + 2) === "; ") end = at + 1;
    let out = window.slice(0, end).trim();
    // Avoid trailing open paren fragments like "under ."
    out = out.replace(/\(\s*[^)]*$/, "").replace(/[:;,\s]+$/g, "").trim();
    if (!/[.!?]$/.test(out)) out = `${out}.`;
    return out;
  }
  // Prefer ending before an unfinished parenthetical.
  const openParen = window.lastIndexOf("(");
  const closeParen = window.lastIndexOf(")");
  let cutAt = window.lastIndexOf(" ");
  if (openParen > closeParen && openParen > 40) cutAt = openParen;
  let out = (cutAt > 40 ? window.slice(0, cutAt) : window).trim();
  out = out.replace(/\(\s*[^)]*$/, "").replace(/[:;,\s]+$/g, "").trim();
  return /[.!?]$/.test(out) ? out : `${out}.`;
}

/**
 * Split into sentences; keep terminator on each.
 * Protects file extensions / domains so "HOW_TO_RUN.md" is not split.
 */
export function splitSentences(prose: string): string[] {
  const t = prose.replace(/\s+/g, " ").trim();
  if (!t) return [];
  const protectedDots = t
    .replace(
      /(\w)\.(md|ts|tsx|js|jsx|mjs|cjs|json|yml|yaml|toml|com|org|io|dev|net|ai|git|txt|sh)\b/gi,
      "$1\u2024$2",
    )
    .replace(
      /(^|[\s/(])\.(data|env|git|npmrc|gitignore|cursor)\b/gi,
      "$1\u2024$2",
    )
    .replace(/(\d)\.(\d)/g, "$1\u2024$2")
    .replace(/\b([A-Z])\./g, "$1\u2024");
  const parts = protectedDots.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [
    protectedDots,
  ];
  return parts
    .map((p) => p.replace(/\u2024/g, ".").trim())
    .filter(Boolean);
}

/**
 * Keep whole sentences. Never end on an ellipsis or a half word.
 * If the first question mark sits just past `maxChars`, keep through that question.
 */
export function wholeSentences(text: string, maxChars: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t || t.length <= maxChars) return t;
  const window = t.slice(0, maxChars);
  const at = Math.max(
    window.lastIndexOf(". "),
    window.lastIndexOf("? "),
    window.lastIndexOf("! "),
  );
  if (at >= 40) return window.slice(0, at + 1).trim();
  const q = t.indexOf("?");
  if (q > 0 && q <= Math.max(maxChars, 900)) return t.slice(0, q + 1).trim();
  const sp = window.lastIndexOf(" ");
  return (sp > 40 ? window.slice(0, sp) : window).trim();
}

/**
 * Complete task summary for humans — 2–4 full sentences, never "…".
 * Ends on a sentence boundary so it reads finished, not cut off.
 */
export function completeTaskSummary(
  text: string,
  opts: { maxSentences?: number; maxChars?: number; title?: string } = {},
): string {
  const maxSentences = opts.maxSentences ?? 3;
  // Keep blurbs complete but compact so more cards fit per Telegram message.
  const maxChars = opts.maxChars ?? 320;

  // Opening paragraphs + a few list lines if the intro ends with ":" (common PR shape).
  const paras = cleanProse(text).split(/\n\s*\n/);
  const firstParas = paras.slice(0, 2).join("\n\n");
  let lines = proseLines(firstParas || text);
  let listStyle = false;
  if (lines.length === 1 && /:\s*$/.test(lines[0]!) && paras[2]) {
    const more = proseLines(paras.slice(2, 5).join("\n\n")).slice(0, 3);
    if (more.length > 0) {
      lines = [
        lines[0]!.replace(/:\s*$/, ""),
        ...more.map((m) => m.replace(/[.]$/, "")),
      ];
      listStyle = true;
    }
  }
  let joined = lines
    .join(listStyle ? "; " : " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!joined) return "";

  // Drop a leading title echo so the blurb does not repeat the bold headline.
  if (opts.title?.trim()) {
    const title = opts.title.trim().replace(/\s+/g, " ");
    if (joined.toLowerCase().startsWith(title.toLowerCase())) {
      joined = joined.slice(title.length).replace(/^[\s:.\-—–]+/, "").trim();
    }
  }

  const sentences = splitSentences(joined).filter((s) => {
    if (s.length < 20) return false;
    if (opts.title && s.toLowerCase() === opts.title.trim().toLowerCase()) {
      return false;
    }
    if (isNoiseLine(s)) return false;
    return true;
  });

  const changes = extractChangeBullets(text).map((c) =>
    /[.!?]$/.test(c) ? c : `${c}.`,
  );

  if (sentences.length === 0) {
    if (changes.length > 0) {
      return finishProse(changes.slice(0, 3).join(" "), maxChars);
    }
    return finishProse(joined, maxChars);
  }

  const picked: string[] = [];
  let len = 0;
  for (const sentence of sentences) {
    if (picked.length >= maxSentences) break;
    const add = (len === 0 ? 0 : 1) + sentence.length;
    if (len + add > maxChars && picked.length > 0) break;
    if (sentence.length > maxChars && picked.length === 0) {
      // Don't return a chopped incomplete opener — fold in Changes instead.
      if (looksIncomplete(sentence) && changes.length > 0) break;
      return finishProse(sentence, maxChars);
    }
    picked.push(sentence);
    len += add;
    // One incomplete opener is enough — complete it from Changes next.
    if (looksIncomplete(sentence)) break;
  }

  if (
    (picked.length === 0 || looksIncomplete(picked[picked.length - 1]!)) &&
    changes.length > 0
  ) {
    const solid = picked.filter((s) => !looksIncomplete(s));
    const dangling = picked.find((s) => looksIncomplete(s));
    const salvaged = dangling ? salvageOpener(dangling) : undefined;
    const opener = solid[0] ?? salvaged;
    const rest = changes.slice(0, opener ? 2 : 3);
    const merged = opener ? [opener, ...rest] : rest;
    return finishProse(merged.join(" "), maxChars + 40);
  }

  if (picked.length === 0) return finishProse(sentences[0]!, maxChars);
  return finishProse(picked.join(" "), maxChars + 40);
}

/** @deprecated Prefer completeTaskSummary — kept for callers that still import it. */
export function shortBlurb(text: string, max = 420): string {
  return completeTaskSummary(text, { maxChars: max, maxSentences: 4 });
}

export function sortByPriority(jobs: JobRecord[]): JobRecord[] {
  return [...jobs].sort((a, b) => {
    const ra = PRIORITY_RANK[a.priority ?? "P1"];
    const rb = PRIORITY_RANK[b.priority ?? "P1"];
    if (ra !== rb) return ra - rb;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

/** Human words — High / Medium / Low (P0 / P1 / P2). Unset → Medium. */
export function priorityWord(priority?: Priority): "High" | "Medium" | "Low" {
  if (priority === "P0") return "High";
  if (priority === "P2") return "Low";
  return "Medium";
}

/** Prefer job.repoUrl; else derive from a GitHub PR/issue URL in detail. */
export function repoUrlFromJob(job: JobRecord): string | undefined {
  if (job.repoUrl?.trim()) return job.repoUrl.trim();
  const match = job.detail.match(
    /https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:pull|issues)\//i,
  );
  return match ? `https://github.com/${match[1]}.git` : undefined;
}

/** `https://github.com/owner/repo/issues/30` from `owner/repo#30` or legacy GH-30 + repoUrl. */
export function ticketIssueUrl(
  ticketId: string,
  repoUrl?: string,
): string | undefined {
  const canonical = parseGithubTicketId(ticketId);
  if (canonical) {
    return `https://github.com/${canonical.owner}/${canonical.repo}/issues/${canonical.number}`;
  }
  const number = githubIssueNumber(ticketId);
  if (number === null || !repoUrl?.trim()) return undefined;
  try {
    const path = repoUrl
      .trim()
      .replace(/^https?:\/\/github\.com\//, "")
      .replace(/\.git$/, "")
      .replace(/\/$/, "");
    const { owner, repo } = parseOwnerRepo(path);
    return `https://github.com/${owner}/${repo}/issues/${number}`;
  } catch {
    return undefined;
  }
}

/** Issue link for a job card when the ticket is a GitHub issue id. */
export function issueUrlForJob(job: JobRecord): string | undefined {
  return ticketIssueUrl(ticketLabel(job), repoUrlFromJob(job));
}

/**
 * Collect every navigable URL for a job — issue, PR/detail URLs, agent UI.
 * Callers render these as links; labels come from the URL shape.
 */
export function collectJobLinks(job: JobRecord): BriefLink[] {
  const out: BriefLink[] = [];
  const seen = new Set<string>();
  const add = (label: string, url: string) => {
    const href = url.trim();
    if (!/^https?:\/\//i.test(href) || seen.has(href)) return;
    seen.add(href);
    out.push({ label, url: href });
  };

  const ticket = ticketLabel(job);
  const issue = issueUrlForJob(job);
  if (issue) add(ticket, issue);

  const found = job.detail.match(/https?:\/\/[^\s)\]>"']+/gi) ?? [];
  for (const raw of found) {
    const url = raw.replace(/[.,;:]+$/, "");
    add(linkLabelForUrl(url), url);
  }

  const agentUrl = resolveCloudAgentUrl(job);
  if (agentUrl) add(linkLabelForUrl(agentUrl), agentUrl);
  return out;
}

/**
 * One spaced card with clear hierarchy:
 * 1 · Medium · GH-38
 * Title (bold)
 * > quieter complete summary (blockquote)
 * links…
 */
export function actionableCard(input: {
  ticket: string;
  summary?: string;
  blurb?: string;
  priority?: Priority;
  /** Review / queue position when order matters (1 = do first). */
  rank?: number;
  /** Any URLs to show as labeled links (issue, PR, agent, …). */
  links?: BriefLink[];
  /** @deprecated Prefer links[] — still honored for one-off notes. */
  issueUrl?: string;
  trailingHtml?: string;
  extra?: string;
  spendLine?: string;
}): string {
  const links = [...(input.links ?? [])];
  if (input.issueUrl && !links.some((l) => l.url === input.issueUrl)) {
    links.unshift({ label: input.ticket, url: input.issueUrl });
  }

  const ticketLink =
    links.find((l) => l.label === input.ticket) ??
    links.find((l) => /\/issues\/\d+/i.test(l.url));
  const otherLinks = links.filter((l) => l !== ticketLink);

  const ticketHtml = ticketLink
    ? link(input.ticket, ticketLink.url)
    : code(input.ticket);
  const rankBit =
    input.rank != null ? `${bold(String(input.rank))} · ` : "";
  const lines = [
    `${rankBit}${bold(priorityWord(input.priority))} · ${ticketHtml}`,
  ];
  if (input.summary?.trim()) {
    lines.push(bold(input.summary.trim()));
  }
  if (input.blurb?.trim() && input.blurb.trim() !== input.summary?.trim()) {
    // Blockquote reads as secondary body copy in Telegram (no font-size API).
    lines.push(quote(input.blurb.trim()));
  }
  for (const l of otherLinks) {
    lines.push(link(l.label, l.url));
  }
  if (input.trailingHtml) {
    // If trailing is a bare URL, still present it as a labeled link.
    lines.push(
      /^https?:\/\//i.test(input.trailingHtml.trim())
        ? labeledUrl(input.trailingHtml)
        : input.trailingHtml,
    );
  }
  if (input.extra?.trim()) lines.push(esc(input.extra.trim()));
  if (input.spendLine?.trim()) lines.push(esc(input.spendLine.trim()));
  return lines.join("\n");
}

/** Join cards with a blank line so Telegram lists are skimmable. */
export function spacedCards(...cards: Array<string | false | null | undefined>): string {
  return cards
    .filter((c): c is string => typeof c === "string" && c.trim().length > 0)
    .join("\n\n");
}

export function ticketLabel(job: JobRecord): string {
  return job.ticketId ?? job.eventId;
}

/** Prefer stored summary; else task-like detail (not a bare URL). */
export function summaryFromJob(job: JobRecord): string | undefined {
  if (job.summary?.trim()) return job.summary.trim();
  const d = job.detail?.trim() ?? "";
  if (!d || /^https?:\/\//i.test(d)) return undefined;
  return shortSummary(d);
}

export function blurbFromJob(job: JobRecord): string | undefined {
  if (job.blurb?.trim()) return job.blurb.trim();
  const d = job.detail?.trim() ?? "";
  if (!d || /^https?:\/\//i.test(d)) return undefined;
  const b = completeTaskSummary(d);
  return b || undefined;
}

/** Show ledger USD as stored — no dollar/cent rounding that hides tiny Judge spend. */
export function formatUsdAmount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0";
  // Ledger writes ≤6 fractional digits; trim trailing zeros only.
  const trimmed = n.toFixed(6).replace(/\.?0+$/, "");
  return `$${trimmed}`;
}

export function formatTicketSpendLine(input: {
  cursorUsd: number;
  typesafeUsd: number;
}): string | undefined {
  if (input.cursorUsd <= 0 && input.typesafeUsd <= 0) return undefined;
  const parts: string[] = [];
  if (input.cursorUsd > 0) {
    parts.push(`Cursor ${formatUsdAmount(input.cursorUsd)}`);
  }
  if (input.typesafeUsd > 0) {
    parts.push(`Judge ${formatUsdAmount(input.typesafeUsd)}`);
  } else if (input.cursorUsd > 0) {
    parts.push(`Judge ${formatUsdAmount(0)}`);
  }
  return parts.length ? parts.join(" · ") : undefined;
}

/** Compact rule — single line, no extra blank gaps around it. */
const SPEND_RULE = "———";

/** Spend section: tight spacing; today vs month clear per vendor. */
export async function formatSpendSection(): Promise<string> {
  const spend = await getSpendBreakdown();
  // Single newlines only — double gaps between Spend / vendors felt unnatural.
  const lines = [
    section("Spend"),
    bold("Cursor Cloud Agents"),
    `Today: ${code(formatUsdAmount(spend.cursorDayUsd))}`,
    `This month: ${code(formatUsdAmount(spend.cursorMonthUsd))}`,
    SPEND_RULE,
    bold("TypeSafe Judge"),
    `Today: ${code(formatUsdAmount(spend.typesafeDayUsd))}`,
    `This month: ${code(formatUsdAmount(spend.typesafeMonthUsd))}`,
    SPEND_RULE,
    bold("Inngest"),
    esc("Not billed in this ledger"),
  ];

  const top = spend.tickets
    .filter((t) => t.cursorUsd + t.typesafeUsd > 0)
    .slice(0, 5);
  if (top.length > 0) {
    lines.push(SPEND_RULE);
    lines.push(bold("By ticket (this month)"));
    for (const t of top) {
      const spendLine = formatTicketSpendLine({
        cursorUsd: t.cursorUsd,
        typesafeUsd: t.typesafeUsd,
      });
      if (spendLine) {
        lines.push(bullet(`${code(t.ticketId)} — ${esc(spendLine)}`));
      }
    }
  }

  return lines.join("\n");
}

/**
 * Clear "do this first" block.
 * `action` is plain text; optional HTML trail (PR link).
 */
export function formatStartHere(input: {
  action: string;
  detail?: string;
  trailingHtml?: string;
}): string {
  const lines = [section("Start here (do this first)"), bold(input.action)];
  if (input.detail?.trim()) lines.push(quote(input.detail.trim()));
  if (input.trailingHtml) lines.push(input.trailingHtml);
  return lines.join("\n");
}
