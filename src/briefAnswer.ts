/**
 * Real brief Q&A — Manager LLM (Cursor) + GitHub PR/issue facts + live factory pulse.
 */
import { canUseManagerLlm, managerLlmChat } from "./managerLlm.ts";
import { resolveCloudAgentUrl } from "./cloudAgentUrl.ts";
import type { LastBriefItem } from "./lastBrief.ts";
import type { BriefThreadTurn } from "./briefThread.ts";
import { fetchIssueMeta, fetchPullRequestMeta } from "./githubTitles.ts";
import { log } from "./log.ts";

const SYSTEM = [
  "You are the Software Factory operator assistant in Telegram.",
  "The human is following up on a morning briefing item (usually a PR).",
  "Answer their actual question using the facts provided — show you understood the ask.",
  "",
  "If they ask to explain / summarize / go further on a ticket or PR, write a real explanation:",
  "1) What the ticket is asking for (one short paragraph)",
  "2) What the PR/issue actually does or proposes (concrete; skip agent checklist boilerplate)",
  "3) Current status (open/draft/review, running/idle if Factory live says so)",
  "4) One optional next step",
  "",
  "Be concrete and honest: if a detail is missing, say what is known and what is not.",
  "Do not invent product/brand/design facts that are not in the context.",
  "Do not paste raw PR templates, HTML comments, or unchecked agent verification lists.",
  "Use Factory live facts when they ask whether something is running, queued, or whether a review was picked up.",
  "You cannot close, merge, approve, or delete PRs from chat — say so clearly and point at the PR link.",
  "Never pretend you already shipped a change unless Factory live facts show a new follow-up/running job.",
  "Never reply with vague acknowledgements like “understood, leaving it alone” when they asked a real question.",
  "",
  "Phone formatting (critical):",
  "- Short paragraphs separated by a blank line",
  "- Or tight bullets with a blank line before the list",
  "- No wall of text, no HTML tags, no markdown headings, no code fences",
  "- Lead with the direct answer",
  "- Always include the Cloud Agent URL when provided — it is the reference to that coding run",
].join("\n");

export async function answerBriefQuestion(input: {
  humanText: string;
  item: LastBriefItem;
  priorTurns?: BriefThreadTurn[];
  /** Compact live factory pulse (running/queued/recent). */
  factoryLive?: string;
}): Promise<string> {
  const context = await gatherItemContext(input.item);
  const thread =
    input.priorTurns && input.priorTurns.length > 0
      ? input.priorTurns
          .slice(-8)
          .map((t) => `${t.role === "human" ? "Human" : "Assistant"}: ${t.text}`)
          .join("\n")
      : "(none)";

  try {
    return await managerLlmChat({
      system: SYSTEM,
      user: [
        `Ticket: ${input.item.ticketId}`,
        `Status: ${input.item.status}`,
        input.item.priority ? `Priority: ${input.item.priority}` : "",
        input.item.prUrl ? `PR: ${input.item.prUrl}` : "",
        input.item.issueUrl ? `Issue: ${input.item.issueUrl}` : "",
        resolveCloudAgentUrl(input.item)
          ? `Cloud Agent: ${resolveCloudAgentUrl(input.item)}`
          : "Cloud Agent: (none on file)",
        "",
        "Brief card:",
        input.item.summary ? `Title/summary: ${input.item.summary}` : "",
        input.item.blurb ? `Blurb: ${input.item.blurb}` : "",
        "",
        "GitHub facts (already cleaned — explain in your own words, do not dump):",
        context,
        "",
        "Factory live:",
        input.factoryLive?.trim() || "(no live snapshot)",
        "",
        "Recent chat on this brief:",
        thread,
        "",
        `Human question: ${input.humanText.trim()}`,
      ]
        .filter(Boolean)
        .join("\n"),
    });
  } catch (error) {
    const err = error instanceof Error ? error.message : String(error);
    if (!(await canUseManagerLlm())) {
      log.warn("brief-answer", "Manager LLM unavailable", { err });
      return [
        "Manager LLM is unavailable right now (same Cursor key as coding).",
        err.slice(0, 200),
        "",
        "Retry in a moment — no invented summary.",
        input.item.prUrl ? `PR: ${input.item.prUrl}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    }
    log.warn("brief-answer", "Manager LLM failed — using fallback", { err });
    return fallbackAnswer(
      input.humanText,
      input.item,
      context,
      input.factoryLive,
    );
  }
}

/** Overview of several brief items (explain the tickets / the brief). */
export async function answerBriefOverview(input: {
  humanText: string;
  items: LastBriefItem[];
  factoryLive?: string;
}): Promise<string> {
  const items = input.items.slice(0, 12);
  try {
    return await managerLlmChat({
      system: [
        "You are the Software Factory operator assistant in Telegram.",
        "The human wants an explanation of the briefing tickets / open PRs — not one wall of text.",
        "Write a short overview: one blank line between tickets.",
        "For each ticket: ticket id, one sentence what it is, status, and PR number if known.",
        "No HTML, no markdown headings, no code fences, no raw PR bodies.",
        "End with: reply with a ticket id (e.g. GH-23) for a deeper explanation.",
      ].join("\n"),
      user: [
        `Human ask: ${input.humanText.trim()}`,
        "",
        "Brief items:",
        ...items.map((item) => {
          const bits = [
            item.ticketId,
            item.rank != null ? `#${item.rank}` : null,
            item.section,
            item.status,
            item.summary || item.blurb,
            item.prUrl,
          ].filter(Boolean);
          return `- ${bits.join(" · ")}`;
        }),
        "",
        "Factory live:",
        input.factoryLive?.trim() || "(none)",
      ].join("\n"),
      maxOutputTokens: 900,
    });
  } catch (error) {
    const err = error instanceof Error ? error.message : String(error);
    log.warn("brief-answer", "Manager LLM unavailable for overview", { err });
    return [
      "Manager LLM is unavailable right now.",
      err.slice(0, 200),
      "",
      "Retry in a moment — no invented overview.",
    ].join("\n");
  }
}

export function wantsBriefOverview(text: string): boolean {
  const t = text.toLowerCase();
  if (
    /\b(gh-\d+|pr\s*#?\s*\d+|#\d+)\b/i.test(t) &&
    !/\b(all|every|these|the)\s+(tickets|items|prs|pull requests)\b/i.test(t)
  ) {
    // Specific ticket/PR — single-item path.
    return false;
  }
  return (
    /\b(explain|summar(?:y|ize)|overview|walk\s*me\s*through|what\s+are)\b[\s\S]{0,48}\b(tickets|items|brief|prs|pull requests)\b/i.test(
      t,
    ) ||
    /\b(all|these|the)\s+(tickets|brief\s+items|open\s+prs)\b/i.test(t) ||
    /\bexplain\s+(the\s+)?brief\b/i.test(t)
  );
}

async function gatherItemContext(item: LastBriefItem): Promise<string> {
  const chunks: string[] = [];
  if (item.prUrl) {
    const pr = await fetchPullRequestMeta(item.prUrl);
    if (pr?.title) chunks.push(`PR title: ${pr.title}`);
    if (pr?.body) chunks.push(`PR substance:\n${extractPrSubstance(pr.body)}`);
  }
  if (item.repoUrl && item.ticketId) {
    const issue = await fetchIssueMeta(item.repoUrl, item.ticketId);
    if (issue?.title) chunks.push(`Issue title: ${issue.title}`);
    if (issue?.body) {
      chunks.push(`Issue substance:\n${extractPrSubstance(issue.body)}`);
    }
  }
  return chunks.length > 0 ? chunks.join("\n\n") : "(no GitHub body fetched)";
}

/**
 * Keep paragraph structure for the LLM; strip agent boilerplate / HTML comments.
 * Prefer Summary / Human answer over raw task checklists.
 */
function extractPrSubstance(raw: string): string {
  let s = raw
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/##\s*Agent verification[\s\S]*?(?=##|$)/gi, "")
    .replace(/GH-\d+\s+STATUS verification[\s\S]*/gi, "")
    .replace(/To show artifacts inline[\s\S]*/gi, "")
    .replace(/^\s*[-*]\s*\[[ xX]\]\s*.*$/gm, "")
    .trim();

  const summary = sectionBody(s, "Summary");
  const human = sectionBody(s, "Human answer");
  const task = sectionBody(s, "Task");
  // Prefer the product decision + summary only — not Notes / agent instructions.
  const decisionLine = human
    ?.split("\n")
    .map((l) => l.trim())
    .find((l) => l && !/^if the brief/i.test(l) && !/^do not invent/i.test(l));
  const preferred = [
    decisionLine ? `Product decision: ${decisionLine}` : "",
    summary ? firstSentences(summary, 2) : "",
    !summary && task ? firstSentences(task, 2) : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  s = cleanMarkdown(preferred || s);
  s = s
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (s.length <= 900) return s || "(empty after cleanup)";
  return `${s.slice(0, 900).trimEnd()}…`;
}

function firstSentences(text: string, n: number): string {
  const cleaned = cleanMarkdown(text).replace(/\s+/g, " ").trim();
  const parts = cleaned.split(/(?<=[.!?])\s+/).filter(Boolean);
  return parts.slice(0, n).join(" ");
}

function sectionBody(md: string, heading: string): string | undefined {
  const re = new RegExp(
    `##\\s*${heading}\\s*\\n([\\s\\S]*?)(?=\\n##\\s|$)`,
    "i",
  );
  const m = md.match(re);
  const body = m?.[1]?.trim();
  return body ? cleanMarkdown(body) : undefined;
}

function cleanMarkdown(s: string): string {
  return s
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, "$1")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function fallbackAnswer(
  humanText: string,
  item: LastBriefItem,
  context: string,
  factoryLive?: string,
): string {
  const what =
    item.blurb?.trim() ||
    item.summary?.trim() ||
    "No short description was saved on the last briefing card.";
  const title = pickLine(context, /^PR title:\s*(.+)$/m);
  const substance = clipParagraphs(
    stripLabel(context, "PR substance:") ||
      stripLabel(context, "Issue substance:") ||
      "",
    650,
  );

  const story = [
    title && title !== what ? title : null,
    substance || null,
  ]
    .filter(Boolean)
    .join("\n\n");

  const parts = [
    `${item.ticketId} — what it is`,
    "",
    what,
    "",
    "What happened",
    "",
    story ||
      "Open the PR for the full write-up — the brief only has the short card above.",
    "",
    "Status",
    "",
    [
      `• ${item.status}`,
      item.section
        ? `• Brief: ${item.section}${item.rank != null ? ` #${item.rank}` : ""}`
        : "",
      factoryLive?.includes("Running now: none")
        ? "• Factory: idle on this ticket right now"
        : factoryLive
          ? `• Factory:\n${factoryLive}`
          : "",
    ]
      .filter(Boolean)
      .join("\n"),
    "",
    "Links",
    "",
    [
      resolveCloudAgentUrl(item) ? `• Cloud Agent: ${resolveCloudAgentUrl(item)}` : "",
      item.prUrl ? `• PR: ${item.prUrl}` : "",
      item.issueUrl ? `• Issue: ${item.issueUrl}` : "",
    ]
      .filter(Boolean)
      .join("\n") || "• (no links on file)",
    "",
    `You asked: ${humanText.trim()}`,
    "",
    "Ask a follow-up (or name another ticket) if you want more detail.",
  ];
  return parts
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function fallbackOverview(
  humanText: string,
  items: LastBriefItem[],
  factoryLive?: string,
): string {
  const cards = items.map((item) => {
    const line =
      item.summary?.trim() || item.blurb?.trim() || "(no summary)";
    const pr = item.prUrl?.match(/\/pull\/(\d+)/)?.[1];
    return [
      `${item.ticketId}${item.rank != null ? ` (#${item.rank})` : ""} — ${item.status}`,
      line,
      pr ? `PR #${pr}` : item.prUrl || "",
    ]
      .filter(Boolean)
      .join("\n");
  });
  return [
    "Here’s what the last brief had on the tickets:",
    "",
    cards.join("\n\n"),
    "",
    factoryLive ? `Factory live:\n${factoryLive}` : "",
    "",
    `You asked: ${humanText.trim()}`,
    "",
    "Reply with a ticket id (e.g. GH-23) for a deeper explanation.",
  ]
    .filter(Boolean)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function pickLine(text: string, re: RegExp): string | undefined {
  const m = text.match(re);
  return m?.[1]?.trim();
}

function stripLabel(text: string, label: string): string {
  const idx = text.indexOf(label);
  if (idx < 0) return "";
  let rest = text.slice(idx + label.length).trim();
  const next = rest.search(/\n(?:PR|Issue) (?:title|substance):/);
  if (next >= 0) rest = rest.slice(0, next).trim();
  return rest;
}

function clipParagraphs(s: string, max: number): string {
  const t = s.trim();
  if (!t) return "";
  if (t.length <= max) return t;
  return `${t.slice(0, max).trimEnd()}…`;
}
