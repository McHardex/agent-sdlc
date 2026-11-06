/**
 * Cloud Agent Coder — the hosted Cursor Cloud Agent that opens the pull request.
 * Resolves CloudAgentCoderPort: Cloud Agents only (CLOUD_AGENT_CODER_API_KEY or workspace override required).
 */
import type { CloudAgentCoderPort } from "./ports.ts";
import {
  canUseCloudAgentCoder,
  createCloudAgentCoder,
} from "./cloudAgentCoder.ts";
import { getEffectiveSettings } from "./workspace.ts";

export async function resolveCloudAgentCoder(): Promise<CloudAgentCoderPort> {
  const settings = await getEffectiveSettings();
  if (!canUseCloudAgentCoder(settings.cloudAgentCoderApiKey)) {
    throw new Error(
      "CLOUD_AGENT_CODER_API_KEY is required — Cloud Agent Coder needs Cursor Cloud Agents",
    );
  }
  return createCloudAgentCoder({ apiKey: settings.cloudAgentCoderApiKey });
}

export async function cloudAgentCoderKind(): Promise<string> {
  const settings = await getEffectiveSettings();
  return canUseCloudAgentCoder(settings.cloudAgentCoderApiKey)
    ? "cursor-cloud-agents"
    : "missing-CLOUD_AGENT_CODER_API_KEY";
}
