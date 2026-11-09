/**
 * Needs_you notifier — re-exports the unified operator ping builder.
 * Prefer importing from operatorNotify for new call sites.
 */
export {
  buildNeedsYouNotify,
  formatDecisionAsk,
  type OperatorPing,
} from "./operatorNotify.ts";
