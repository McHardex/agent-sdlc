/**
 * Judge — judgment plug (classify, notify, PR watch, ambiguous CI).
 * Production uses TypeSafe Judge via createTypeSafeJudge (required).
 */
import type { CiObservation, ClassifierPort, Priority } from "./ports.ts";
import type { CoderModelOption } from "./coderModelCatalog.ts";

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
   * (Judge is choice-only — the manager fills prose; do not echo raw human text as an ask.)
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

/** Cost/quality band for Cloud Agents model selection. */
export type CoderModelBand = "cheap" | "standard" | "strong";

export type CoderModelChoice = {
  band: CoderModelBand;
  /** Concrete model id from the profile allowlist mapping. */
  modelId: string;
  reason: string;
};

export type JudgePort = ClassifierPort & {
  /** Attention router: interrupt now, hold for morning digest, or stay silent — with why. */
  shouldNotify: (input: {
    outcome: OutcomeKind;
    priority?: Priority;
    title?: string;
    body?: string;
  }) => Promise<NotifyJudgment>;

  /**
   * Should we actively follow this PR (reviews/conflicts), pause, close, or ask?
   * Hard facts (merged/closed/missing) are decided outside Judge; this is for open PRs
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
   * Hard red and clear green are decided outside Judge.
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
    /** Latest jobs, open decisions, journal — local memory, not a guess. */
    memoryFacts?: string;
  }) => Promise<HumanReplyJudgment>;

  /**
   * Pick the Cloud Agents model for this ticket. With a catalog, Judge picks a
   * concrete model by role/strength/cost; otherwise a band from the allowlist.
   */
  chooseCoderModel: (input: {
    text: string;
    priority?: Priority;
    allowlist: Partial<Record<CoderModelBand, string>>;
    defaultBand: CoderModelBand;
    catalog?: CoderModelOption[];
    /** Earlier coder runs on this ticket, e.g. "composer-2.5 → needs_you". */
    history?: string[];
  }) => Promise<CoderModelChoice>;

  /**
   * Should the Cloud Agent plan first, implement directly, or ask the human?
   * Manager never asks the human to pick plan vs agent unless Judge is unsure.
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

  /**
   * Ticket orientation: should we send a plain-English brief (+ link digests)
   * before grill/coding, or is the operator already oriented?
   */
  orientTicket: (input: {
    text: string;
    priority?: Priority;
  }) => Promise<OrientJudgment>;

  /**
   * Delivery shape before coding: one PR vs stacked atomic layers.
   * Default bias: single_pr unless clear multi-unit risk.
   */
  chooseDeliveryShape: (input: {
    text: string;
    priority?: Priority;
  }) => Promise<DeliveryShapeJudgment>;
};

/** single_pr = normal path; stacked = manager plans layers then codes tip only. */
export type DeliveryShapeAction = "single_pr" | "stacked";

export type DeliveryShapeJudgment = {
  action: DeliveryShapeAction;
  reason: string;
};

/** Pre-coder refinement brake — clear vs ask one material question. */
export type GrillAction = "clear" | "ask";

export type GrillJudgment = {
  action: GrillAction;
  reason: string;
};

/** Pre-grill orientation — clear vs send a simple-English ticket brief. */
export type OrientAction = "clear" | "orient";

export type OrientJudgment = {
  action: OrientAction;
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
