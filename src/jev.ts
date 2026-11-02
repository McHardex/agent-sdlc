/**
 * Jev — judgment plug (classify, notify, PR watch, ambiguous CI).
 * Production uses TypeSafe Jev via createJevAi (required).
 */
import type { CiObservation, ClassifierPort, Priority } from "./ports.ts";

export type NotifyAction = "now" | "digest" | "silent";

/** Attention router judgment — interrupt, hold for briefing, or stay quiet, with why. */
export type NotifyJudgment = {
  action: NotifyAction;
  reason: string;
};

export type OutcomeKind =
  | "pr_opened"
  | "needs_you"
  | "review_addressed"
  | "ignored_noise"
  | "paused_budget"
  | "queued"
  | "other";

/** What the manager should do with a remembered pull request. */
export type PrWatchAction = "watch" | "pause" | "close" | "needs_you";

export type PrWatchJudgment = {
  action: PrWatchAction;
  reason: string;
};

export type PrGithubFacts = {
  state: "open" | "closed";
  draft: boolean;
  merged: boolean;
  mergeable: boolean | null;
  mergeableState: string;
  conflicting: boolean;
  title?: string;
};

/** What the manager should do after an ambiguous CI observation. */
export type CiJudgeAction = "pass" | "fail" | "pending" | "needs_you";

export type CiJudgment = {
  action: CiJudgeAction;
  reason: string;
};

/**
 * Natural-language reply from the human (Telegram / Slack / …).
 * Same judgment for every inbox — only the transport differs.
 */
export type HumanReplyAction =
  | "resume_coding"
  | "dismiss"
  | "still_needs_you"
  | "human_question"
  | "ignore";

export type HumanReplyJudgment = {
  action: HumanReplyAction;
  /** Which open needs_you ticket this reply is about (when several are open). */
  ticketId?: string;
  /**
   * For resume_coding: short fact/preference for the coding brief.
   * (Jev is choice-only — the manager fills prose; do not echo raw human text as an ask.)
   */
  note?: string;
  reason: string;
};

export type OpenNeedsYou = {
  ticketId: string;
  detail: string;
  repoUrl?: string;
  agentId?: string;
  agentUrl?: string;
};

/** Compact brief item for Jev (no long blurbs in the choice state). */
export type BriefFollowUpItem = {
  ticketId: string;
  status: string;
  section: string;
  rank?: number;
  summary?: string;
  hasPr?: boolean;
};

/**
 * Follow-up on the last morning brief (Q&A only — manager answers; no chat actions).
 * - answer: reply about the bound item (questions, close/merge asks, skip, etc.)
 * - clarify: need ticket / item number
 * - ignore: unrelated chatter
 */
export type BriefFollowUpAction = "answer" | "clarify" | "ignore";

export type BriefFollowUpJudgment = {
  action: BriefFollowUpAction;
  ticketId?: string;
  reason: string;
};

/** Cost/quality band for Cloud Agents model selection. */
export type CoderModelBand = "cheap" | "standard" | "strong";

export type CoderModelChoice = {
  band: CoderModelBand;
  /** Concrete model id from the profile allowlist mapping. */
  modelId: string;
  reason: string;
};

export type JevPort = ClassifierPort & {
  /** Attention router: interrupt now, hold for morning digest, or stay silent — with why. */
  shouldNotify: (input: {
    outcome: OutcomeKind;
    priority?: Priority;
    title?: string;
    body?: string;
  }) => Promise<NotifyJudgment>;

  /**
   * Should we actively follow this PR (reviews/conflicts), pause, close, or ask?
   * Hard facts (merged/closed/missing) are decided outside Jev; this is for open PRs
   * including drafts and other ambiguous states.
   */
  judgePullRequest: (input: {
    prUrl: string;
    ticketId?: string;
    currentStatus: "pr_opened" | "pr_paused";
    github: PrGithubFacts;
  }) => Promise<PrWatchJudgment>;

  /**
   * Soft/unclear CI (cancelled, timed_out, …) — decide pass / fail / wait / ask.
   * Hard red and clear green are decided outside Jev.
   */
  judgeCi: (input: {
    prUrl: string;
    observation: CiObservation;
  }) => Promise<CiJudgment>;

  /**
   * Human replied in natural language (phone Telegram, Slack, …).
   * Decide: resume coding with their answer, dismiss, ask again, or ignore.
   */
  judgeHumanReply: (input: {
    text: string;
    openNeedsYou: OpenNeedsYou[];
  }) => Promise<HumanReplyJudgment>;

  /**
   * Human is chatting about the last morning brief (no open needs_you).
   * Jev chooses the route; the manager composes the Telegram answer / acts.
   */
  judgeBriefFollowUp: (input: {
    text: string;
    items: BriefFollowUpItem[];
    /** Ticket already bound from text (GH-N / #3) when known. */
    hintedTicketId?: string;
  }) => Promise<BriefFollowUpJudgment>;

  /**
   * Pick a Cloud Agents model band for this ticket (mapped to real ids by the manager).
   */
  chooseCoderModel: (input: {
    text: string;
    priority?: Priority;
    allowlist: Partial<Record<CoderModelBand, string>>;
    defaultBand: CoderModelBand;
  }) => Promise<CoderModelChoice>;

  /**
   * Should the Cloud Agent plan first, implement directly, or ask the human?
   * Manager never asks the human to pick plan vs agent unless Jev is unsure.
   */
  chooseCoderMode: (input: {
    text: string;
    priority?: Priority;
  }) => Promise<CoderModeChoice>;

  /**
   * Ticket grill (async refinement): is the brief clear enough to code/plan,
   * or must we ask the human one material question first?
   */
  grillTicket: (input: {
    text: string;
    priority?: Priority;
  }) => Promise<GrillJudgment>;
};

/** Pre-coder refinement brake — clear vs ask one material question. */
export type GrillAction = "clear" | "ask";

export type GrillJudgment = {
  action: GrillAction;
  reason: string;
};

/** Cloud Agents conversation mode for the first run. */
export type CoderRunMode = "plan" | "agent";

export type CoderModeAction = CoderRunMode | "needs_you";

export type CoderModeChoice = {
  action: CoderModeAction;
  reason: string;
  /** When needs_you — short question for the human. */
  note?: string;
};
