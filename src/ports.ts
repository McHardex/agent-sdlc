/**
 * Shared contracts for the out-of-loop control plane.
 * Use cases call these ports; adapters (Cloud Agents, GitHub/Jira, webhook, …) plug in behind them.
 */

/**
 * Priority band for queue / Judge attention routing (now vs digest vs silent).
 */
export type Priority = "P0" | "P1" | "P2";

/**
 * Routing decision from Judge (TypeSafe) — required in production.
 * - ready_to_code: hand to Cloud Agent Coder (CloudAgentCoderPort)
 * - needs_you: ask the human; do not code
 * - noise: ignore (e.g. LGTM / nit on a review)
 */
export type Classification = {
  label: "ready_to_code" | "needs_you" | "noise";
  priority: Priority;
  confidence: number;
};

/**
 * Extra context for review comments — never classify review text alone.
 * Ticket Intake may omit this; processReview should always supply it for PRs.
 */
export type ClassifyContext = {
  ticketId?: string;
  /** Ticket / layer goal the PR was meant to satisfy. */
  ticketGoal?: string;
  prUrl?: string;
  changedFiles?: string[];
  /** Short diff / patch excerpt. */
  diffSummary?: string;
  /** Who left the comment. */
  commenter?: "human" | "bot" | "unknown";
  commenterLogin?: string;
};

/** Classify half of JudgePort (tickets + review comments). */
export type ClassifierPort = {
  classify: (input: {
    text: string;
    context?: ClassifyContext;
  }) => Promise<Classification>;
};

/**
 * Observe company CI on an open PR (checks / status context).
 * The worker does not own runners — it only reads results.
 * - pass: green, or no checks configured
 * - fail: hard red → coder followUp
 * - pending: checks still running (manager may still mark PR ready)
 * - needs_you: Judge could not safely decide on an ambiguous CI signal
 * - ambiguous: soft/unclear failures (cancelled, timed_out, …) — Judge should judge
 */
export type CiObservation = {
  outcome: "pass" | "fail" | "pending" | "needs_you";
  detail: string;
  /** Soft/unclear signal — ask Judge before acting. */
  ambiguous?: boolean;
  failedCheckNames?: string[];
};

export type CiPort = {
  observePullRequest: (input: { prUrl: string }) => Promise<CiObservation>;
};

/** Result of startTask — either a PR, or a mid-run human ask (same agent kept). */
export type StartTaskResult = {
  branch: string;
  /** Cloud Agents id — reuse on followUp / steer. */
  agentId?: string;
  /** Cursor UI URL for the agent when provided. */
  agentUrl?: string;
  activeRunId?: string;
  prUrl?: string;
  prBody?: string;
  /** Coder blocked on a product decision — do not invent; ask the human. */
  needsHuman?: { question: string };
  usage?: {
    totalTokens?: number;
    inputTokens?: number;
    outputTokens?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
  };
  cost?: {
    rawCostCents?: number;
    chargedCents?: number;
  };
};

/**
 * Cloud Agent Coder — the hosted Cursor Cloud Agent that opens the pull request.
 * Swappable coding plug. Cursor Cloud Agents only today (`CLOUD_AGENT_CODER_API_KEY` required).
 */
export type CloudAgentCoderPort = {
  /**
   * Open a new branch + PR for a fresh ticket.
   * Body should follow the repo PR template when present; PR Readiness Check still requires
   * acceptance criteria to appear in `prBody`.
   */
  startTask: (input: {
    repoUrl: string;
    task: string;
    /** Explicit Cloud Agents model id (from GET /v1/models). */
    modelId?: string;
    /**
     * Cloud Agents conversation mode for the first run.
     * `plan` explores first; the adapter then followUps to implement.
     */
    mode?: "plan" | "agent";
    /**
     * Git ref to start from (default branch, or previous stacked-PR layer branch).
     */
    startingRef?: string;
    /**
     * Pre-PR verify band from runJob. Heavy keeps autoCreatePR off until Matt is done.
     */
    verifyBand?: "light" | "heavy";
    /** Ticket key for the per-ticket Cloud Agent cap and spend attribution. */
    ticketId?: string;
    /**
     * When false (default), an existing ledger agent is continued via followUp
     * instead of POST /agents. Set true for setup-blocked fresh retries.
     */
    allowNewCloudAgent?: boolean;
    /** From ledger / memory when the latest job row dropped agentId. */
    preferAgentId?: string;
    /** When >1, reuse agent but open this stack layer's PR (not layer 1's). */
    stackedPrLayer?: number;
  }) => Promise<StartTaskResult>;
  /**
   * Push a follow-up commit on an existing PR branch
   * (review feedback or CI fix — do not open a second PR).
   */
  followUp: (input: {
    repoUrl: string;
    branch: string;
    comment: string;
    agentId?: string;
    prUrl?: string;
    modelId?: string;
    mode?: "plan" | "agent";
    /** Needed when the old agent is archived and a fresh one must be created. */
    ticketId?: string;
  }) => Promise<{
    pushed: true;
    needsHuman?: { question: string };
    /** Set when the follow-up run already opened or updated a PR. */
    prUrl?: string;
    branch?: string;
  }>;
  /**
   * Inject guidance into a live Cloud Agent turn (delivery: steer).
   * Used when the human steers a running job from Telegram/Slack.
   */
  steer: (input: {
    agentId: string;
    text: string;
  }) => Promise<{ delivery: "steered" | "queued" }>;
};

/**
 * Job lifecycle statuses.
 * - abandoned: stale claim cleared; does not block Ticket Intake again
 * - archived: operator pruned; Cloud Agent archived when present; does not block Ticket Intake
 * - pr_opened: actively watching (reviews / conflicts)
 * - pr_paused: still our PR, but Judge says do not follow up yet (e.g. draft)
 * - pr_closed: merged/closed/Judge said stop; blocks Ticket Intake again; dropped from review poll
 * - ignored_noise: Judge said noise; does not block Ticket Intake again
 */
export type JobStatus =
  | "running"
  | "queued"
  | "pr_opened"
  | "pr_paused"
  | "pr_closed"
  | "needs_you"
  | "paused_budget"
  | "ignored_duplicate"
  | "ignored_noise"
  | "abandoned"
  | "archived";

/** One persisted job row. */
export type JobRecord = {
  eventId: string;
  status: JobStatus;
  /** Task text for running/queued; PR URL or reason for terminal statuses. */
  detail: string;
  createdAt: string;
  /** Stable ticket key for cross-event dedupe (e.g. SANDBOX-1). */
  ticketId?: string;
  /** Needed to resume a queued ticket without re-asking the tracker. */
  repoUrl?: string;
  /** PR branch — needed for review follow-ups on the same branch. */
  branch?: string;
  /** Cloud Agents id when the coder was Cloud Agents. */
  agentId?: string;
  /** Active Cloud Agents run id when known. */
  activeRunId?: string;
  /** Cursor UI URL for the live agent. */
  agentUrl?: string;
  /** Model id used for this coding run (cost / audit). */
  modelId?: string;
  /** Short human skim line (survives compaction when detail becomes a PR URL). */
  summary?: string;
  /** 1–2 sentence context for digests (what this ticket/PR is about). */
  blurb?: string;
  /** Judge priority at classify time — used in morning digest / status. */
  priority?: Priority;
  /** Parent ticket id when this job is a stacked-PR layer (usually same as ticketId). */
  stackedPrId?: string;
  /** 1-based stacked-PR layer index when delivery shape is stacked. */
  stackedPrLayer?: number;
  /**
   * Why this row is waiting / was claimed — scheduler ranks review > promote > new.
   */
  queueKind?: "review" | "promote" | "new";
  /** Open PR URL when compaction dropped dedicated pr_opened rows. */
  prUrl?: string;
};

/**
 * Job log for the active workspace.
 * Append with saveJob; compact with replaceJobs (keeps latest meaningful row per ticket).
 */
export type MemoryPort = {
  saveJob: (job: JobRecord) => Promise<void>;
  listJobs: () => Promise<JobRecord[]>;
  /** Replace the whole log (compaction). */
  replaceJobs: (jobs: JobRecord[]) => Promise<void>;
};

/**
 * Optional tap targets on a notify (Telegram inline buttons today; Slack later).
 * Free-text replies still work when the human needs to add context.
 */
export type NotifyChoice = {
  /** Button label shown to the human. */
  label: string;
  /** Short stable value (Telegram callback_data budget is tight). */
  value: string;
  /**
   * answer = resume with value; dismiss = skip; type_more = keep asking in chat;
   * focus = set manager-desk ticket focus (no coder resume).
   */
  kind: "answer" | "dismiss" | "type_more" | "focus";
};

/**
 * Human-facing messages (PR ready, needs decision, morning briefing).
 * Console by default; Telegram / Slack / webhook from the profile.
 */
export type NotifierPort = {
  notify: (input: {
    title: string;
    body: string;
    /**
     * When true, `body` is Telegram HTML (bold/code/links). Telegram sends as-is;
     * other adapters strip tags to plain text.
     */
    bodyIsHtml?: boolean;
    /** When set, adapters that support it attach quick-reply controls. */
    choices?: NotifyChoice[];
    /** Ticket these choices belong to (required for button callbacks). */
    ticketId?: string;
  }) => Promise<void>;
};

/**
 * Work item from any tracker (GitHub Issues today; Jira later).
 * The manager only sees Ticket — adapters map vendor fields here.
 */
export type Ticket = {
  id: string;
  title: string;
  body: string;
  /** Coding repo the Cloud Agent should open a PR against. */
  repoUrl: string;
  /** Human-openable link in the source tracker. */
  url?: string;
};

/**
 * Where tickets come from. Swap adapters without changing the worker:
 * GitHub Issues (now), Jira later.
 */
export type TrackerPort = {
  listAssigned: () => Promise<Ticket[]>;
};

/** One meeting (notes dump) the worker can mine for action items. */
export type MeetingNote = {
  id: string;
  title: string;
  body: string;
  /** When the meeting happened (ISO). */
  heldAt: string;
};

/**
 * Meetings → work. Adapters later: Notion, Granola, Fireflies, pasted notes.
 * Today: stub notes; extraction turns action lines into Tickets.
 */
export type MeetingPort = {
  listRecent: () => Promise<MeetingNote[]>;
};

