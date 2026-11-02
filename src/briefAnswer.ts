/**
 * Real brief Q&A — cheap Gemini + GitHub PR/issue facts (not a template dump).
 */
import { cheapChat, canUseCheapLlm } from "./cheapLlm.ts";
import type { LastBriefItem } from "./lastBrief.ts";
import type { BriefThreadTurn } from "./briefThread.ts";
import { fetchIssueMeta, fetchPullRequestMeta } from "./githubTitles.ts";
import { log } from "./log.ts";

const SYSTEM = [
  "You are the Software Factory operator assistant in Telegram.",
  "The human is following up on a morning briefing item (usually a PR).",
  "Answer their actual question using the facts provided — show you understood the ask.",
  "Be concrete and honest: if a detail is missing (e.g. brand name), say what is known and what is not.",
  "Do not invent product/brand/design facts that are not in the context.",
  "Capabilities from this chat: explain brief/PR/issue context; you cannot close, merge, approve, or delete PRs; you cannot push commits or run the coder from this Q&A path.",
  "If they ask you to close/merge/approve a PR: say clearly that you cannot do that from chat, they should do it on GitHub (use the PR link), and answer any related question.",
  "If they ask you to keep coding / change the PR: say this chat is Q&A-only right now — they can leave a GitHub review comment if they want the coder to pick it up.",
  "Never reply with vague acknowledgements like “understood, leaving it alone” when they asked a real question.",
  "Keep the reply short and scannable for a phone:",
  "- 2–5 short paragraphs or tight bullets",
  "- No HTML, no markdown headings, no code fences",
  "- Lead with the direct answer, then 1–2 supporting points, then optional next step",
].join(" ");

export async function answerBriefQuestion(input: {
  humanText: string;
  item: LastBriefItem;
  priorTurns?: BriefThreadTurn[];
}): Promise<string> {
  const context = await gatherItemContext(input.item);
  const thread =
    input.priorTurns && input.priorTurns.length > 0
      ? input.priorTurns
          .slice(-8)
          .map((t) => `${t.role === "human" ? "Human" : "Assistant"}: ${t.text}`)
          .join("\n")
      : "(none)";

  if (!canUseCheapLlm()) {
    log.warn("brief-answer", "No GOOGLE_GENERATIVE_AI_API_KEY — fallback summary");
    return fallbackAnswer(input.humanText, input.item, context);
  }

  try {
    return await cheapChat({
      system: SYSTEM,
      user: [
        `Ticket: ${input.item.ticketId}`,
        `Status: ${input.item.status}`,
        input.item.priority ? `Priority: ${input.item.priority}` : "",
        input.item.prUrl ? `PR: ${input.item.prUrl}` : "",
        input.item.issueUrl ? `Issue: ${input.item.issueUrl}` : "",
        "",
        "Brief card:",
        input.item.summary ? `Title/summary: ${input.item.summary}` : "",
        input.item.blurb ? `Blurb: ${input.item.blurb}` : "",
        "",
        "GitHub facts:",
        context,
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
    log.warn("brief-answer", "LLM answer failed — using fallback", {
      err: error instanceof Error ? error.message : String(error),
    });
    return fallbackAnswer(input.humanText, input.item, context);
  }
}

async function gatherItemContext(item: LastBriefItem): Promise<string> {
  const chunks: string[] = [];
  if (item.prUrl) {
    const pr = await fetchPullRequestMeta(item.prUrl);
    if (pr?.title) chunks.push(`PR title: ${pr.title}`);
    if (pr?.body) chunks.push(`PR body:\n${softClip(pr.body, 3500)}`);
  }
  if (item.repoUrl && item.ticketId) {
    const issue = await fetchIssueMeta(item.repoUrl, item.ticketId);
    if (issue?.title) chunks.push(`Issue title: ${issue.title}`);
    if (issue?.body) chunks.push(`Issue body:\n${softClip(issue.body, 2500)}`);
  }
  return chunks.length > 0 ? chunks.join("\n\n") : "(no GitHub body fetched)";
}

function softClip(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max).trimEnd()}…`;
}

function fallbackAnswer(
  humanText: string,
  item: LastBriefItem,
  context: string,
): string {
  const lines = [
    `On ${item.ticketId}:`,
    item.summary?.trim() || "(no summary on the brief)",
    item.blurb?.trim() ? `\n${item.blurb.trim()}` : "",
    context.includes("PR title:") || context.includes("Issue title:")
      ? `\nFrom GitHub:\n${softClip(context, 900)}`
      : "",
    item.prUrl ? `\n${item.prUrl}` : "",
    "",
    `You asked: ${humanText.trim()}`,
    "I only have the brief + GitHub text above — if a brand/name isn’t named there, it isn’t specified yet.",
  ];
  return lines.filter(Boolean).join("\n");
}
