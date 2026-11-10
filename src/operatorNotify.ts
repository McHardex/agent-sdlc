/**
 * All operator-facing notifier pings — one structured shape per kind.
 * Phone-scannable: short title, airy sections, only meaningful choices.
 */
import type { NotifyChoice } from "./ports.ts";
import { decisionOnly } from "./humanReplyCompose.ts";
import {
  needsYouChoices,
  controlChoices,
  ticketPickChoices,
} from "./needsYouChoices.ts";
import {
  buildDecisionContext,
  resolveNeedsYouAsk,
  cleanNotifyProse,
  extractLatestGrillBody,
  proseAfterMark,
  ORIENT_MARK,
  WAYFINDER_MARK,
} from "./needsYouAsk.ts";
import {
  formatSetupBlockedDetail,
  parseSetupBlockedDetail,
  SETUP_BLOCKED_MARK,
} from "./jobBlockerAsk.ts";
import { ticketIssueUrl, wholeSentences } from "./humanBrief.ts";
import { formatBriefReplyHtml } from "./briefFollowUpCompose.ts";
import {
  TELEGRAM_BODY_SOFT_MAX,
  blocks,
  bold,
  bullet,
  code,
  esc,
  italic,
  labeled,
  labeledUrl,
  link,
  quote,
} from "./telegramFormat.ts";

export type OperatorPing = {
  title: string;
  body: string;
  bodyIsHtml: true;
  choices?: NotifyChoice[];
  ticketId?: string;
};

const RETRY_CHOICE: NotifyChoice = {
  label: "Retry now",
  value: "retry",
  kind: "answer",
};

const GOT_IT_CHOICE: NotifyChoice = {
  label: "Got it — continue",
  value: "got it",
  kind: "answer",
};

const CLEAR_MAP_CHOICE: NotifyChoice = {
  label: "Continue",
  value: "map clear",
  kind: "answer",
};

function linkMeta(input: {
  ticketId?: string;
  issueUrl?: string;
  prUrl?: string;
  agentUrl?: string;
  repoUrl?: string;
}): string[] {
  const issueUrl =
    input.issueUrl?.trim() ||
    (input.ticketId
      ? ticketIssueUrl(input.ticketId, input.repoUrl)
      : undefined);
  const meta: string[] = [];
  if (issueUrl) {
    meta.push(
      bullet(
        input.ticketId
          ? link(input.ticketId, issueUrl)
          : labeledUrl(issueUrl),
      ),
    );
  }
  if (input.prUrl) meta.push(bullet(labeledUrl(input.prUrl)));
  if (input.agentUrl) {
    meta.push(bullet(link("Cloud coding agent", input.agentUrl)));
  }
  return meta;
}

function dismissOnly(): NotifyChoice[] {
  return controlChoices().filter((c) => c.kind === "dismiss");
}

function ticketLine(ticketId?: string): string | null {
  return ticketId ? code(ticketId) : null;
}

function trimBody(html: string): string {
  const t = html.trim();
  if (t.length <= TELEGRAM_BODY_SOFT_MAX) return t;
  return `${t.slice(0, TELEGRAM_BODY_SOFT_MAX - 20).replace(/<[^>]*$/, "").trimEnd()}\n\n…`;
}

/** Desk action ack — pickup, retry, intake, unarchive, prioritize, … */
export function buildDeskAckNotify(input: {
  kind: string;
  ticketId?: string;
  lead: string;
  detailLines?: string[];
  next?: string;
  agentUrl?: string;
  prUrl?: string;
  repoUrl?: string;
}): OperatorPing {
  const kindLabel = input.kind.trim() || "Desk";
  const details = (input.detailLines ?? []).slice(0, 5);
  const meta = linkMeta({
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
    ...(input.agentUrl ? { agentUrl: input.agentUrl } : {}),
    ...(input.prUrl ? { prUrl: input.prUrl } : {}),
    ...(input.repoUrl ? { repoUrl: input.repoUrl } : {}),
  });
  const lead = wholeSentences(cleanNotifyProse(input.lead), 500);
  const next = input.next
    ? wholeSentences(cleanNotifyProse(input.next), 180)
    : "";
  // Natural chat ack — lead, then optional imperative next as a second sentence.
  const prose = next && !lead.toLowerCase().includes(next.toLowerCase().slice(0, 24))
    ? `${lead}\n\n${next}`
    : lead;
  const body = trimBody(
    blocks(
      ticketLine(input.ticketId),
      esc(prose),
      details.length
        ? details
            .map((l) => bullet(esc(cleanNotifyProse(l).slice(0, 160))))
            .join("\n")
        : null,
      meta.length ? meta.join("\n") : null,
    ),
  );
  return {
    title: input.ticketId ? `${kindLabel} · ${input.ticketId}` : kindLabel,
    body,
    bodyIsHtml: true,
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
  };
}

/** Phone-sized excerpt of a GitHub review comment (Bugbot markdown, long threads, …). */
export function reviewCommentExcerpt(comment: string, maxChars = 320): string {
  const plain = cleanNotifyProse(comment)
    .replace(/\s*#{1,6}\s+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return wholeSentences(plain, maxChars);
}

/** Review webhook / poll — never dump raw markdown into Telegram. */
export function buildReviewActivityNotify(input: {
  kind: "addressed" | "conflict" | "needs_input" | "noise";
  ticketId?: string;
  prUrl?: string;
  repoUrl?: string;
  agentUrl?: string;
  comment: string;
  commenterUser?: string;
  stackLabel?: string;
}): OperatorPing {
  const excerpt = reviewCommentExcerpt(input.comment, 360);
  const meta = linkMeta({
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
    ...(input.prUrl ? { prUrl: input.prUrl } : {}),
    ...(input.repoUrl ? { repoUrl: input.repoUrl } : {}),
    ...(input.agentUrl ? { agentUrl: input.agentUrl } : {}),
  });
  const who =
    input.commenterUser?.trim() &&
    !/^cursor\[bot\]|^bugbot$/i.test(input.commenterUser.trim())
      ? esc(input.commenterUser.trim())
      : null;
  const titles: Record<typeof input.kind, string> = {
    addressed: "Review follow-up",
    conflict: "Merge conflicts",
    needs_input: "Review needs you",
    noise: "Review ignored",
  };
  const leads: Record<typeof input.kind, string> = {
    addressed: "The coder is addressing a review comment on this pull request.",
    conflict: "The coder is resolving merge conflicts on this pull request.",
    needs_input: "This review needs your decision before we change code.",
    noise: "Treated as review noise — no automated code change.",
  };
  const next =
    input.kind === "needs_input"
      ? "Reply here with what you want, or open the PR for full context."
      : input.kind === "addressed" || input.kind === "conflict"
        ? "I'll message you if something blocks or needs you."
        : "";
  const body = trimBody(
    blocks(
      ticketLine(input.ticketId),
      esc(leads[input.kind]),
      input.stackLabel
        ? bullet(esc(cleanNotifyProse(input.stackLabel).slice(0, 120)))
        : null,
      labeled("Review comment", quote(esc(excerpt))),
      who ? labeled("Who", who) : null,
      meta.length ? meta.join("\n") : null,
      next ? esc(next) : null,
    ),
  );
  const base = titles[input.kind];
  return {
    title: input.ticketId ? `${base} · ${input.ticketId}` : base,
    body,
    bodyIsHtml: true,
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
  };
}

/** PR opened — review, not a fake decision. */
export function buildPrReadyNotify(input: {
  ticketId?: string;
  prUrl: string;
  agentUrl?: string;
  summary?: string;
  repoUrl?: string;
}): OperatorPing {
  const meta = linkMeta(input);
  const body = trimBody(
    blocks(
      ticketLine(input.ticketId),
      input.summary
        ? quote(esc(cleanNotifyProse(input.summary).slice(0, 240)))
        : null,
      meta.length ? meta.join("\n") : bullet(labeledUrl(input.prUrl)),
      esc("Review the PR. Reply here if you want more coding on it."),
    ),
  );
  return {
    title: input.ticketId
      ? `PR ready · ${input.ticketId}`
      : "PR ready for review",
    body,
    bodyIsHtml: true,
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
  };
}

/** Daily budget hit. */
export function buildBudgetPausedNotify(input: {
  ticketId?: string;
  detail: string;
}): OperatorPing {
  const body = trimBody(
    blocks(
      ticketLine(input.ticketId),
      labeled(
        "What happened",
        quote(esc(cleanNotifyProse(input.detail).slice(0, 280))),
      ),
      labeled(
        "What you should do",
        quote(
          esc(
            "Raise the daily cap or wait until tomorrow, then Start the factory again.",
          ),
        ),
      ),
    ),
  );
  return {
    title: input.ticketId
      ? `Paused · ${input.ticketId}`
      : "Paused — daily budget",
    body,
    bodyIsHtml: true,
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
  };
}

/** Which ticket? with focus buttons. */
export function buildWhichTicketNotify(input: {
  ticketIds: string[];
  draft?: string;
}): OperatorPing {
  const ids = [...new Set(input.ticketIds.filter(Boolean))].slice(0, 6);
  if (ids.length === 0) {
    return {
      title: "Which ticket?",
      body: trimBody(
        blocks(
          quote(
            esc(
              "I need a ticket id (e.g. owner/repo#12). Reply with the full id.",
            ),
          ),
        ),
      ),
      bodyIsHtml: true,
    };
  }
  const lead =
    input.draft?.trim() ||
    "Tap a ticket, or reply with the full id.";
  const body = trimBody(
    blocks(
      quote(esc(cleanNotifyProse(lead).slice(0, 240))),
      ids.map((id) => bullet(code(id))).join("\n"),
    ),
  );
  return {
    title: "Which ticket?",
    body,
    bodyIsHtml: true,
    choices: ticketPickChoices(ids),
    // Focus buttons encode their own ticket; anchor is only for keyboard routing.
    ticketId: ids[0]!,
  };
}

/** Chat / clarifier reply — Cursor-like prose, lightly formatted for Telegram. */
export function buildChatReplyNotify(input: {
  title: string;
  reply: string;
  ticketId?: string;
  choices?: NotifyChoice[];
}): OperatorPing {
  const body = trimBody(
    blocks(
      ticketLine(input.ticketId),
      formatBriefReplyHtml(input.reply),
    ),
  );
  return {
    // Soft title — Telegram shows it; keep ticket in the body code line.
    title: input.title,
    body,
    bodyIsHtml: true,
    ...(input.choices?.length ? { choices: input.choices } : {}),
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
  };
}

/** Human dismissed a needs_you. */
export function buildDismissNotify(input: {
  ticketId: string;
  note?: string;
}): OperatorPing {
  return buildDeskAckNotify({
    kind: "Stopped",
    ticketId: input.ticketId,
    lead: input.note?.trim() || "Left this alone for now.",
    next: "Say if you want it back on the board.",
  });
}

function buildSetupBlockedNotify(input: {
  ticketId?: string;
  ask: string;
  agentUrl?: string;
  prUrl?: string;
  issueUrl?: string;
  repoUrl?: string;
}): OperatorPing {
  const parsed = parseSetupBlockedDetail(input.ask);
  const happened =
    parsed?.whatHappened ||
    wholeSentences(cleanNotifyProse(decisionOnly(input.ask)), 500);
  const youDo =
    parsed?.whatYouDo ||
    "Fix the blocker, then reply here when you want a retry.";
  const kindLabel =
    parsed?.kind === "billing"
      ? "Billing"
      : parsed?.kind === "auth"
        ? "Auth"
        : parsed?.kind === "capacity"
          ? "Capacity"
          : "Setup";
  const meta = linkMeta(input);
  const body = trimBody(
    blocks(
      ticketLine(input.ticketId),
      bold(`${kindLabel} blocked`),
      labeled("What happened", quote(esc(happened))),
      labeled("What you should do", quote(esc(youDo))),
      meta.length ? meta.join("\n") : null,
      esc("Reply when ready — or tap Retry now."),
    ),
  );
  return {
    title: input.ticketId
      ? `Blocked · ${input.ticketId}`
      : "Blocked — fix then retry",
    body,
    bodyIsHtml: true,
    choices: [RETRY_CHOICE, ...dismissOnly()],
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
  };
}

/** Strip markdown chrome so Telegram bold doesn't show leftover `**`. */
function stripMdChrome(s: string): string {
  return s
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/_{1,2}([^_]+)_{1,2}/g, "$1")
    .replace(/\*+/g, "")
    .trim();
}

function shortHeading(s: string, max: number): string {
  const t = s.trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(" ");
  return (sp > max * 0.5 ? cut.slice(0, sp) : cut).trim();
}

type GrillQ = { label: string; ask: string; rec: string };

/** Parse Q1… blocks from grill markdown (emoji or **Q1** styles). */
function parseGrillQuestions(body: string): GrillQ[] {
  const text = body.replace(/\r\n/g, "\n");
  const starts: Array<{ index: number }> = [];
  for (const m of text.matchAll(
    /(?:^|\n)[ \t]*(?:❓\s*)?(?:\*\*)?Q(\d+)(?:\*\*)?\b[^\n]*/gi,
  )) {
    const index = (m.index ?? 0) + (m[0].startsWith("\n") ? 1 : 0);
    starts.push({ index });
  }

  const blocksRaw: string[] =
    starts.length === 0
      ? [
          text
            .split("\n")
            .filter(
              (l) =>
                !/^(Answer each|Reply in Telegram|Reply with your|Reply:|Grill round|\d+\s+yes)/i.test(
                  l.trim(),
                ),
            )
            .join("\n")
            .trim(),
        ].filter(Boolean)
      : starts.map((s, i) => {
          const end = i + 1 < starts.length ? starts[i + 1]!.index : text.length;
          return text.slice(s.index, end).trim();
        });

  return blocksRaw.map((chunk, i) => {
    const lines = chunk
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !/^---+$/.test(l));
    const head = stripMdChrome(lines[0] ?? "");
    const qm = head.match(/^Q(\d+)\s*[-–—:.)]\s*(.*)$/i);
    const num = qm?.[1] ?? String(i + 1);
    let rest = qm?.[2] ?? head;
    let title = rest;
    let askFromHead = "";
    const questionEnd = rest.search(/\?/);
    const colon = rest.indexOf(":");
    if (questionEnd >= 0 && questionEnd <= 140) {
      title = rest.slice(0, questionEnd + 1).trim();
      askFromHead = rest.slice(questionEnd + 1).trim();
    } else if (colon > 0 && colon <= 72) {
      title = rest.slice(0, colon).trim();
      askFromHead = rest.slice(colon + 1).trim();
    } else {
      title = shortHeading(rest, 64);
    }
    const recLine = lines.find(
      (l) =>
        /^(➡️|→)/.test(l) ||
        /\*\*Recommended\*\*/i.test(l) ||
        /^Recommended:/i.test(stripMdChrome(l)),
    );
    const ask = wholeSentences(
      cleanNotifyProse(
        [askFromHead, ...lines.slice(1).filter((l) => l !== recLine).map(stripMdChrome)]
          .filter(Boolean)
          .join(" "),
      ),
      800,
    );
    const rec = recLine
      ? wholeSentences(
          cleanNotifyProse(
            stripMdChrome(recLine)
              .replace(/^(➡️|→)\s*/, "")
              .replace(/^Recommended:\s*/i, ""),
          ),
          240,
        )
      : "";
    return {
      label: `Q${num} — ${stripMdChrome(title) || "Question"}`,
      ask,
      rec,
    };
  });
}

/** Render Grill Q cards — short titles, full ask in quote, max 3 on phone. */
function formatGrillQuestionsHtml(body: string): string {
  const questions = parseGrillQuestions(body.trim());
  if (questions.length === 0) {
    return quote(esc("Answer the open grill questions."));
  }

  const shown = questions.slice(0, 6);
  const more = questions.length - shown.length;
  const cards = shown.map((q) =>
    blocks(
      bold(shortHeading(q.label, 72)),
      q.ask ? quote(esc(q.ask)) : null,
      q.rec ? labeled("Rec", esc(q.rec)) : null,
    ),
  );
  if (more > 0) {
    cards.push(
      esc(`…+${more} more — reply yes to accept all recommended`),
    );
  }
  return cards.filter(Boolean).join("\n\n");
}

function buildGrillNotify(input: {
  ticketId?: string;
  ask: string;
  agentUrl?: string;
  prUrl?: string;
  issueUrl?: string;
  repoUrl?: string;
}): OperatorPing {
  const raw = input.ask.replace(/\r\n/g, "\n");
  const { round, body: grillBody } = extractLatestGrillBody(raw);
  const questionsHtml = formatGrillQuestionsHtml(
    grillBody || resolveNeedsYouAsk(raw),
  );
  const choiceSeed = cleanNotifyProse(grillBody || resolveNeedsYouAsk(raw)).slice(
    0,
    400,
  );
  const meta = linkMeta(input);
  const body = trimBody(
    blocks(
      ticketLine(input.ticketId),
      bold(round != null ? `Grill · round ${round}` : "Grill"),
      questionsHtml,
      meta.length ? meta.join("\n") : null,
      esc("Reply: 1 yes, 2 no, and so on. Tap Yes to all to accept every recommendation."),
    ),
  );
  const parsedChoices = needsYouChoices(choiceSeed);
  const answerChoices = parsedChoices.filter((c) => c.kind === "answer");
  const controlChoicesOnly = parsedChoices.filter((c) => c.kind !== "answer");
  const grillChoices =
    answerChoices.length > 0
      ? [...answerChoices, ...controlChoicesOnly]
      : [
          {
            label: "Yes to all recommended",
            value: "yes to all",
            kind: "answer" as const,
          },
          ...controlChoicesOnly,
        ];
  return {
    title: input.ticketId
      ? `Grill · ${input.ticketId}`
      : "Grill — need your answers",
    body,
    bodyIsHtml: true,
    choices: grillChoices,
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
  };
}

function buildOrientNotify(input: {
  ticketId?: string;
  ask: string;
  agentUrl?: string;
  prUrl?: string;
  issueUrl?: string;
  repoUrl?: string;
}): OperatorPing {
  const lead = wholeSentences(
    cleanNotifyProse(
      proseAfterMark(input.ask, ORIENT_MARK) || resolveNeedsYouAsk(input.ask),
    ),
    800,
  );
  const meta = linkMeta(input);
  const body = trimBody(
    blocks(
      ticketLine(input.ticketId),
      quote(esc(lead)),
      meta.length ? meta.join("\n") : null,
      esc("Tap Got it to continue, or reply with a change."),
    ),
  );
  return {
    title: input.ticketId
      ? `Orient · ${input.ticketId}`
      : "Orient — read then continue",
    body,
    bodyIsHtml: true,
    choices: [GOT_IT_CHOICE, ...dismissOnly()],
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
  };
}

function buildWayfinderNotify(input: {
  ticketId?: string;
  ask: string;
  agentUrl?: string;
  prUrl?: string;
  issueUrl?: string;
  repoUrl?: string;
}): OperatorPing {
  const lead = wholeSentences(
    cleanNotifyProse(
      proseAfterMark(input.ask, WAYFINDER_MARK) || resolveNeedsYouAsk(input.ask),
    ),
    800,
  );
  const meta = linkMeta(input);
  const body = trimBody(
    blocks(
      ticketLine(input.ticketId),
      quote(esc(lead)),
      meta.length ? meta.join("\n") : null,
      esc("Tap Continue when this is right, or reply with a change."),
    ),
  );
  return {
    title: input.ticketId
      ? `Wayfinder · ${input.ticketId}`
      : "Wayfinder — decision map",
    body,
    bodyIsHtml: true,
    choices: [CLEAR_MAP_CHOICE, ...controlChoices()],
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
  };
}

function buildDecisionNotify(input: {
  ticketId?: string;
  ask: string;
  taskPreview?: string;
  context?: string;
  summary?: string;
  agentUrl?: string;
  prUrl?: string;
  issueUrl?: string;
  repoUrl?: string;
}): OperatorPing {
  const rawAsk = decisionOnly(input.ask).trim() || input.ask.trim();
  const question = resolveNeedsYouAsk(rawAsk);
  const contextSource =
    input.context?.trim() ||
    buildDecisionContext(
      [input.taskPreview, input.ask, input.summary].filter(Boolean).join("\n\n"),
    );
  const context = wholeSentences(cleanNotifyProse(contextSource), 600);
  const summary = input.summary?.trim()
    ? wholeSentences(cleanNotifyProse(input.summary), 400)
    : undefined;
  const choices = needsYouChoices(question);
  const hasAnswers = choices.some((c) => c.kind === "answer");
  const meta = linkMeta(input);
  const body = trimBody(
    blocks(
      ticketLine(input.ticketId),
      bold(question),
      summary &&
        summary.toLowerCase() !== question.toLowerCase() &&
        !question.toLowerCase().includes(summary.toLowerCase().slice(0, 40))
        ? italic(summary)
        : null,
      context &&
        context.toLowerCase() !== question.toLowerCase() &&
        (!summary || context.toLowerCase() !== summary.toLowerCase())
        ? labeled("What's this about", quote(context))
        : null,
      meta.length ? meta.join("\n") : null,
      esc(
        hasAnswers
          ? "Tap one. Or reply in your own words."
          : "Reply with what you want done.",
      ),
    ),
  );
  return {
    title: input.ticketId
      ? `Decision · ${input.ticketId}`
      : "Decision needed",
    body,
    bodyIsHtml: true,
    choices,
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
  };
}

/**
 * needs_you ping — routes by marked detail shape.
 * Prefer writing ## markers at the source (finish / gates / humanize).
 */
export function buildNeedsYouNotify(input: {
  ticketId?: string;
  ask: string;
  taskPreview?: string;
  context?: string;
  summary?: string;
  agentUrl?: string;
  prUrl?: string;
  issueUrl?: string;
  repoUrl?: string;
}): OperatorPing {
  const ask = input.ask || "";
  if (
    ask.includes(SETUP_BLOCKED_MARK) ||
    /^##\s*Setup blocked\b/im.test(ask)
  ) {
    return buildSetupBlockedNotify(input);
  }
  if (/^##\s*Grill(\s+round\s+\d+)?\b/im.test(ask)) {
    return buildGrillNotify(input);
  }
  if (/^##\s*Orient\b/im.test(ask)) {
    return buildOrientNotify(input);
  }
  if (/^##\s*Wayfinder\b/im.test(ask)) {
    return buildWayfinderNotify(input);
  }
  if (/^##\s*Decision\b/im.test(ask)) {
    return buildDecisionNotify(input);
  }

  // Legacy unmarked: instructional prose (no ?) → Blocked; else Decision.
  const plain = cleanNotifyProse(decisionOnly(ask));
  const hasQuestion = /\?/.test(plain);
  if (!hasQuestion && plain.length >= 12) {
    const wrapped = formatSetupBlockedDetail({
      kind: "other",
      whatHappened: wholeSentences(plain, 500),
      whatYouDo:
        "Fix the blocker, then reply here (or tap Retry now) when you want another attempt.",
      ...(input.ticketId ? { ticketId: input.ticketId } : {}),
    });
    return buildSetupBlockedNotify({ ...input, ask: wrapped });
  }
  return buildDecisionNotify(input);
}

/** Product classify needs_you — Decision mark, never Grill. */
export function formatDecisionAsk(
  question: string,
  ticketPreview: string,
): string {
  return [
    "## Decision",
    question.trim(),
    "",
    "Ticket:",
    ticketPreview.replace(/\s+/g, " ").slice(0, 240),
  ].join("\n");
}
