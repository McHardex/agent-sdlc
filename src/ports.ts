/**
 * Shared contracts for the out-of-loop control plane.
 * Use cases call these ports; adapters (Cloud Agents, GitHub/Jira, webhook, …) plug in behind them.
 */

/**
 * Priority band for queue / future Jev notify judgment.
 * Today: PR-ready and needs_you always notify; digests come later via Jev.
 */
export type Priority = "P0" | "P1" | "P2";

/**
 * Cheap routing decision (rules stand-in today; real Jev AI later).
 * - ready_to_code: hand to CoderPort
 * - needs_you: ask the human; do not code
 * - noise: ignore (e.g. LGTM / nit on a review)
 */
export type Classification = {
  label: "ready_to_code" | "needs_you" | "noise";
  priority: Priority;
  confidence: number;
};

/** Classifies tickets and review comments. */
export type ClassifierPort = {
  classify: (input: { text: string }) => Promise<Classification>;
};

/**
 * Observe company CI on an open PR (checks / status context).
 * The worker does not own runners — it only reads results.
 * - pass: green, or no checks configured
 * - fail: at least one completed check failed → coder followUp
 * - pending: checks still running → re-observe, do not followUp yet
 */
export type CiObservation = {
  outcome: "pass" | "fail" | "pending";
  detail: string;
};

export type CiPort = {
  observePullRequest: (input: { prUrl: string }) => Promise<CiObservation>;
};

/**
 * Hosted coding plug.
 * Cursor Cloud Agents only (`CURSOR_API_KEY` required).
 */
export type CoderPort = {
  /**
   * Open a new branch + PR for a fresh ticket.
   * Body should follow the repo PR template when present; DoD still requires
   * acceptance criteria to appear in `prBody`.
   */
  startTask: (input: {
    repoUrl: string;
    task: string;
  }) => Promise<{
    prUrl: string;
    prBody: string;
    branch: string;
    /** Cloud Agents id — reuse on followUp when present. */
    agentId?: string;
    /** Token usage when the coder reports it (for budget USD). */
    usage?: {
      totalTokens?: number;
      inputTokens?: number;
      outputTokens?: number;
      cacheReadTokens?: number;
      cacheWriteTokens?: number;
    };
    /** Billed cost from Cloud Agents usage API (cents). */
    cost?: {
      rawCostCents?: number;
      chargedCents?: number;
    };
  }>;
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
  }) => Promise<{ pushed: true }>;
};

/**
 * One persisted job row.
 * status values used today:
 * running | queued | pr_opened | pr_closed | needs_you | paused_budget | ignored_duplicate | abandoned
 * (`abandoned` = stale claim cleared; does not block re-intake)
 * (`pr_closed` = PR merged/closed on GitHub; blocks re-intake, dropped from review poll)
 */
export type JobRecord = {
  eventId: string;
  status: string;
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
  designFileKey?: string;
  designNodeId?: string;
};

/** Append-only job log (file-backed locally). */
export type MemoryPort = {
  saveJob: (job: JobRecord) => Promise<void>;
  listJobs: () => Promise<JobRecord[]>;
};

/**
 * Human-facing messages (PR ready, needs decision, morning briefing).
 * Console by default; SLACK_WEBHOOK_URL or NOTIFY_WEBHOOK_URL selects HTTP.
 */
export type NotifierPort = {
  notify: (input: { title: string; body: string }) => Promise<void>;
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
  /** Optional design file (Figma file key, etc.) for UI tickets. */
  designFileKey?: string;
  designNodeId?: string;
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

/**
 * Design context for UI tickets (Figma, Penpot, …).
 *
 * Live context: coder + Figma MCP `get_design_context` on the ticket URL.
 * Control plane only places that URL in the brief (no REST).
 */
export type DesignSnapshot = {
  fileKey: string;
  nodeId?: string;
  title: string;
  summary: string;
  /** Deep link for Figma MCP get_design_context. */
  url?: string;
};

export type DesignPort = {
  /** Reserved for MCP-client adapters later; brief already carries the URL. */
  getSnapshot: (input: {
    fileKey: string;
    nodeId?: string;
  }) => Promise<DesignSnapshot>;
};
