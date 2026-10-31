/**
 * CoderPort: Cloud Agents only (CURSOR_API_KEY or workspace override required).
 */
import type { CoderPort } from "./ports.ts";
import {
  canUseCloudAgentsCoder,
  createCloudAgentsCoder,
} from "./cloudAgentsCoder.ts";
import { getEffectiveSettings } from "./workspace.ts";

export async function resolveCoder(): Promise<CoderPort> {
  const settings = await getEffectiveSettings();
  if (!canUseCloudAgentsCoder(settings.cursorApiKey)) {
    throw new Error(
      "CURSOR_API_KEY is required — Cloud Agents is the only coder",
    );
  }
  return createCloudAgentsCoder({ apiKey: settings.cursorApiKey });
}

export async function coderKind(): Promise<string> {
  const settings = await getEffectiveSettings();
  return canUseCloudAgentsCoder(settings.cursorApiKey)
    ? "cursor-cloud-agents"
    : "missing-CURSOR_API_KEY";
}
