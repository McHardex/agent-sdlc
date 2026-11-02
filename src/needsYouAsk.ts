/**
 * Pull a single clear decision from ticket / needs_you detail for Telegram.
 * Never dump the whole markdown ticket as the "ask."
 */
import { completeTaskSummary } from "./humanBrief.ts";
import { extractGrillQuestion } from "./ticketGrill.ts";

const GRILL_MARK = /^##\s*Grill\s*$/im;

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
  if (GRILL_MARK.test(raw)) {
    const after = raw.split(GRILL_MARK)[1] ?? "";
    const beforeTicket = after.split(/\nTicket:\s*/i)[0] ?? after;
    const q = cleanNotifyProse(beforeTicket);
    if (q.length >= 8) return q.slice(0, 280);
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
  if (
    fromQ &&
    !/^What's the one product decision/i.test(fromQ) &&
    fromQ.length < 220
  ) {
    return cleanNotifyProse(fromQ);
  }

  return cleanNotifyProse(
    "What's the one product decision I must not invent before coding? Reply clear to proceed as written.",
  );
}
