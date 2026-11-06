import type { CoderModelBand } from "../judge.ts";
import type { JudgePort } from "../judge.ts";
import { discoverCloudAgentCoderModelAllowlist } from "../cloudAgentCoderModels.ts";
import { log } from "../log.ts";
import { getEffectiveSettings } from "../workspace.ts";

export type CoderModelPick = {
  modelId?: string;
  modelBand?: CoderModelBand;
  modelReason: string;
};

/** Resolve allowlist + Judge band pick (or Cursor account default). */
export async function pickCoderModelForJob(input: {
  who: string;
  text: string;
  notifyPriority: "P0" | "P1" | "P2" | undefined;
  judge: JudgePort;
}): Promise<CoderModelPick> {
  const settings = await getEffectiveSettings();
  const discovered = await discoverCloudAgentCoderModelAllowlist({
    apiKey: settings.cloudAgentCoderApiKey,
  });
  const allowlist: Partial<Record<CoderModelBand, string>> = {
    ...discovered.allowlist,
    ...(settings.coderModelCheap ? { cheap: settings.coderModelCheap } : {}),
    ...(settings.coderModelStandard
      ? { standard: settings.coderModelStandard }
      : {}),
    ...(settings.coderModelStrong ? { strong: settings.coderModelStrong } : {}),
  };
  if (Object.keys(allowlist).length === 0) {
    const testFallback =
      process.env.AGENT_SDLC_DATA_DIR?.trim() ||
      process.env.CLOUD_AGENT_CODER_MODEL_ID?.trim();
    if (testFallback && process.env.CLOUD_AGENT_CODER_MODEL_ID?.trim()) {
      allowlist.standard = process.env.CLOUD_AGENT_CODER_MODEL_ID.trim();
    } else if (process.env.AGENT_SDLC_DATA_DIR?.trim()) {
      allowlist.standard = "composer-2";
    }
  }

  if (Object.keys(allowlist).length === 0) {
    log.info("job", "Using Cursor account default coder model", {
      ticket: input.who,
    });
    return { modelReason: "cursor-account-default" };
  }

  const modelPick = await input.judge.chooseCoderModel({
    text: input.text,
    priority: input.notifyPriority,
    allowlist,
    defaultBand: settings.coderModelDefaultBand,
  });
  log.info("job", "Judge picked a coder model", {
    ticket: input.who,
    band: modelPick.band,
    modelId: modelPick.modelId,
    reason: modelPick.reason,
  });
  return {
    modelId: modelPick.modelId,
    modelBand: modelPick.band,
    modelReason: modelPick.reason,
  };
}
