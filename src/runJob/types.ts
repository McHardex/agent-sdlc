import type {
  CiPort,
  CloudAgentCoderPort,
  MemoryPort,
  NotifierPort,
} from "../ports.ts";
import type { JudgePort } from "../judge.ts";
import type { StackedPrPlannerPort } from "../stackedPrPlanner.ts";
import type { runQualityGate } from "../qualityGate.ts";

/** Hard cap so a flaky Cloud Agent Coder cannot burn the daily budget. */
export const MAX_CLOUD_AGENT_CODER_ATTEMPTS = 3;

/** Re-export — canonical definition lives in postPrAutomatedCap.ts. */
export { MAX_POST_PR_AUTOMATED_FOLLOW_UPS } from "../postPrAutomatedCap.ts";

/** Post-PR Manager Spec+Standards review→fix→re-review rounds (independent of follow-up count). */
export const MAX_POST_PR_QUALITY_GATE_ROUNDS = 3;

/** @deprecated use MAX_CLOUD_AGENT_CODER_ATTEMPTS */
export const MAX_CODER_ATTEMPTS = MAX_CLOUD_AGENT_CODER_ATTEMPTS;

export type RunJobInput = {
  eventId: string;
  text: string;
  repoUrl: string;
  dailySpendUsd: number;
  dailyCapUsd: number;
  monthlySpendUsd: number;
  monthlyCapUsd: number;
  /** Required — TypeSafe Judge (or hermetic test double). */
  judge: JudgePort;
  coder: CloudAgentCoderPort;
  ci: CiPort;
  memory: MemoryPort;
  notifier: NotifierPort;
  ticketId?: string;
  /** When true, do not chain another drain (prevents deep recursion). */
  isDrain?: boolean;
  /** Skip Judge delivery-shape + planner (stack promote already decided). */
  skipDeliveryShape?: boolean;
  stackedPrId?: string;
  stackedPrLayer?: number;
  /** Previous stack layer branch (or repo default). */
  startingRef?: string;
  /** Stack layer planner (default: Cursor Manager LLM). */
  stackedPrPlanner?: StackedPrPlannerPort;
  /**
   * After a stacked layer PR opens with pending CI, wait in-process then promote.
   * Defaults: ~6 min (36 × 10s). Override in hermetic tests (e.g. delayMs: 0).
   */
  stackedPrCiWait?: { attempts?: number; delayMs?: number };
  /**
   * Quality gate after PR Readiness Check (default: Manager LLM fresh-eyes).
   * Hermetic tests inject a clean stub to avoid live Manager LLM spend.
   */
  qualityGate?: typeof runQualityGate;
  /**
   * Refresh PR body before PR Readiness Check / after followUps (default: GitHub fetch).
   * Hermetic tests may return the coder's last known body.
   */
  fetchPrBody?: (prUrl: string) => Promise<string>;
};
