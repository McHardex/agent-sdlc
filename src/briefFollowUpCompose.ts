/**
 * Manager-authored prose for brief follow-up (Jev chooses the route only).
 */
import type { LastBriefItem } from "./lastBrief.ts";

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

export function composeBriefDismissAck(ticketId: string): string {
  return `Understood — leaving ${ticketId} alone for now. Say if you want it back on the board.`;
}
