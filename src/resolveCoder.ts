/**
 * CoderPort: Cloud Agents only (CURSOR_API_KEY required).
 */
import type { CoderPort } from "./ports.ts";
import {
  canUseCloudAgentsCoder,
  cloudAgentsCoder,
} from "./cloudAgentsCoder.ts";

export function resolveCoder(): CoderPort {
  if (!canUseCloudAgentsCoder()) {
    throw new Error(
      "CURSOR_API_KEY is required — Cloud Agents is the only coder",
    );
  }
  return cloudAgentsCoder;
}

export function coderKind(): string {
  return canUseCloudAgentsCoder()
    ? "cursor-cloud-agents"
    : "missing-CURSOR_API_KEY";
}
