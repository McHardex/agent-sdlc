/**
 * Pick CoderPort: Cloud Agents when CURSOR_API_KEY is set, else deprecated E2B.
 */
import type { CoderPort } from "./ports.ts";
import { coder as e2bCoder } from "./coder.ts";
import {
  canUseCloudAgentsCoder,
  cloudAgentsCoder,
} from "./cloudAgentsCoder.ts";

export function resolveCoder(): CoderPort {
  if (canUseCloudAgentsCoder()) return cloudAgentsCoder;
  console.warn(
    "CURSOR_API_KEY unset — using deprecated E2B coder; set the key for Cloud Agents",
  );
  return e2bCoder;
}

export function coderKind(): string {
  if (canUseCloudAgentsCoder()) return "cursor-cloud-agents";
  return "e2b-thin (deprecated)";
}
