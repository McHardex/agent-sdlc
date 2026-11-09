/**
 * Pull a single clear decision from ticket / needs_you detail for Telegram.
 * Never dump the whole markdown ticket as the "ask."
 */
import { completeTaskSummary } from "./humanBrief.ts";
import { extractGrillQuestion } from "./ticketGrill.ts";

/** Non-capturing — `String.split` must not insert capture groups into the array. */
export const GRILL_MARK = /^##\s*Grill(?:\s+round\s+\d+)?\b/im;
export const ORIENT_MARK = /^##\s*Orient\b/im;
export const DECISION_MARK = /^##\s*Decision\b/im;
export const WAYFINDER_MARK = /^##\s*Wayfinder\b/im;

/**
 * Prose after a ## Mark heading, stopping at Ticket: / next ##.
 * Shared by notify builders and resolveNeedsYouAsk.
 * Uses exec+slice (never split-with-captures) so optional round groups stay safe.
 */
export function proseAfterMark(detail: string, mark: RegExp): string {
  const raw = detail.replace(/\r\n/g, "\n").trim();
  const re = new RegExp(mark.source, mark.flags.replace("g", ""));
  const m = re.exec(raw);
  if (!m) return "";
  const after = raw.slice(m.index + m[0].length);
  const beforeTicket = (after.split(/\nTicket:\s*/i)[0] ?? after).trim();
  return cleanNotifyProse(
    beforeTicket
      .replace(/^Here is a plain-English brief[\s\S]*?skip ahead\.\s*/i, "")
      .replace(/^This work needs a decision map[\s\S]*?\n+/i, "")
      .replace(/^Reply\s+\*\*got it\*\*[^\n]*\n+/im, "")
      .replace(/^Answer each question[^\n]*\n+/im, "")
      .replace(/^Reply in Telegram[^\n]*\n+/im, "")
      .replace(/^Reply with your answers[^\n]*\n+/im, ""),
  );
}

/**
 * Latest ## Grill / ## Grill round N body (multiline, instructions stripped).
 * Prefer this over resolveNeedsYouAsk for Grill pings — keeps Q blocks intact.
 */
export function extractLatestGrillBody(detail: string): {
  round?: number;
  body: string;
} {
  const raw = detail.replace(/\r\n/g, "\n");
  let start = -1;
  let markLen = 0;
  let round: number | undefined;
  for (const m of raw.matchAll(/^##\s*Grill(?:\s+round\s+(\d+))?\b[^\n]*/gim)) {
    start = m.index ?? -1;
    markLen = m[0].length;
    const n = m[1] ? Number(m[1]) : undefined;
    if (n != null && Number.isFinite(n)) round = n;
  }
  if (start < 0) {
    const fallback = proseAfterMark(raw, GRILL_MARK);
    return fallback ? { body: fallback } : { body: "" };
  }
  let body = raw.slice(start + markLen);
  body = (body.split(/\nTicket:\s*/i)[0] ?? body).trim();
  body = body
    .replace(/^Answer each question[^\n]*\n+/im, "")
    .replace(/^Reply in Telegram[^\n]*\n+/im, "")
    .replace(/^Reply with your answers[^\n]*\n+/im, "")
    // LLM sometimes repeats "Grill round N** — reply…" inside the body.
    .replace(/^\*{0,2}Grill round \d+\*{0,2}[^\n]*\n+/im, "")
    .trim();
  return round != null ? { round, body } : { body };
}

/** Strip markdown chrome for phone-sized copy. */
export function cleanNotifyProse(s: string): string {
  return s
    .replace(/\r\n/g, "\n")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^#+\s*/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** One short "what is this ticket" line — not the full body. */
export function ticketOneLiner(text: string): string {
  let t = text.replace(/^GH-\d+\s*:\s*/i, "").trim();
  const goal = t.match(/##\s*Goal\s*\n+([^\n#]+)/i);
  if (goal?.[1]) return cleanNotifyProse(goal[1]).slice(0, 120);
  const title = t.match(/stress-[^\n]+/i);
  if (title) return cleanNotifyProse(title[0]).slice(0, 120);
  const first = t
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith("#") && !l.startsWith("---"));
  return cleanNotifyProse(first || t).slice(0, 120);
}

/**
 * Plain-English situation for a decision ping — enough to answer without
 * opening the tracker when you're juggling many tickets.
 */
export function buildDecisionContext(taskText: string): string {
  const raw = taskText.replace(/\r\n/g, "\n").trim();
  // Drop an already-rendered grill ask wrapper; keep the underlying ticket.
  const withoutGrillAsk = raw
    .replace(/^##\s*Grill\s*\n[\s\S]*?(?=\nTicket:\s*|\n##\s+|$)/i, "")
    .replace(/^\s*Ticket:\s*/i, "")
    .replace(/^GH-\d+\s*:\s*/i, "")
    .trim();
  const body = withoutGrillAsk || raw;

  const section = (name: string): string | undefined => {
    const m = body.match(
      new RegExp(`##\\s*${name}[^\\n]*\\n+([\\s\\S]*?)(?=\\n##\\s|$)`, "i"),
    );
    return m?.[1] ? cleanNotifyProse(m[1]) : undefined;
  };

  const goal = section("Goal");
  const preference = section("Preference(?:\\s+to\\s+confirm)?(?:\\s*\\([^)]*\\))?");
  const parts: string[] = [];
  if (goal) parts.push(goal.slice(0, 240));
  if (preference) parts.push(preference.slice(0, 200));
  if (parts.length > 0) {
    return parts.join(" ").replace(/\s+/g, " ").trim().slice(0, 420);
  }

  const titleLine = body
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith("#") && !l.startsWith("---"));
  return completeTaskSummary(body, {
    maxSentences: 3,
    maxChars: 360,
    ...(titleLine ? { title: cleanNotifyProse(titleLine).slice(0, 90) } : {}),
  });
}

/**
 * If detail is a ## Grill block, return only the question line(s).
 * Otherwise extract a decision from free ticket text.
 */
export function resolveNeedsYouAsk(detail: string): string {
  const raw = detail.replace(/\r\n/g, "\n").trim();
  for (const [mark, max] of [
    [ORIENT_MARK, 420],
    [GRILL_MARK, 280],
    [WAYFINDER_MARK, 360],
    [DECISION_MARK, 320],
  ] as const) {
    const q = proseAfterMark(raw, mark);
    if (q.length >= 8) return q.slice(0, max);
  }
  return extractDecisionAsk(raw);
}

/** Form one concrete question a human can answer in one tap/message. */
export function extractDecisionAsk(text: string): string {
  const cleaned = text.replace(/\r\n/g, "\n");

  const labelMatch = cleaned.match(
    /label\s+(?:\*\*([^*]+)\*\*|\*([^*]+)\*|"([^"]+)"|([A-Za-z][\w ]{0,40}))/i,
  );
  const labelRaw =
    labelMatch?.[1] ||
    labelMatch?.[2] ||
    labelMatch?.[3] ||
    labelMatch?.[4];
  const labelHint = labelRaw
    ? ` Suggested label: ${cleanNotifyProse(labelRaw)}.`
    : "";

  // CTA / button color decisions — keep the ask short and buttonable.
  if (
    /cta|button|signup/i.test(cleaned) &&
    (/\bblue\b/i.test(cleaned) || /\bgreen\b/i.test(cleaned))
  ) {
    return `Which signup CTA color — brand blue or brand green?${labelHint} Reply with color and label.`;
  }

  // Explicit Prefer X for the Y …
  const prefer = cleaned.match(
    /Prefer\s+\*{0,2}([^*\n]+?)\*{0,2}\s+for\s+the\s+(.+?)(?:,\s*label|\.|$)/i,
  );
  if (prefer) {
    const choice = cleanNotifyProse(prefer[1]!);
    const subject = cleanNotifyProse(prefer[2]!);
    return `Confirm ${subject}: ${choice}${
      labelRaw ? ` (label ${cleanNotifyProse(labelRaw)})` : ""
    } — or reply with your override.`;
  }

  const fromQ = extractGrillQuestion(cleaned);
  if (fromQ && fromQ.length < 220) {
    return cleanNotifyProse(fromQ);
  }

  // No template product-decision ask — ground the ping in this ticket.
  const about = ticketOneLiner(cleaned);
  return cleanNotifyProse(
    `Need your call on: ${about}. Reply with the decision, or clear to proceed as written.`,
  );
}
