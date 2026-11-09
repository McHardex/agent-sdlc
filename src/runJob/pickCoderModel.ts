import type { CoderModelBand } from "../judge.ts";
import type { JudgePort } from "../judge.ts";
import { getTicketSpend } from "../budget.ts";
import { discoverCloudAgentCoderModelAllowlist } from "../cloudAgentCoderModels.ts";
import { buildCoderModelCatalog } from "../coderModelCatalog.ts";
import { recordJournal } from "../journal.ts";
import { log } from "../log.ts";
import { memory } from "../memory.ts";
import { getEffectiveSettings } from "../workspace.ts";

/** Once a ticket's Cursor spend this month reaches this, the strong band is not used. */
export const STRONG_MODEL_TICKET_CEILING_USD = Number(
  process.env.STRONG_MODEL_TICKET_CEILING_USD ?? 3,
);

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
  ticketId?: string;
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
  // Cursor's `default` routes to a premium model; standard work runs on the cheap model.
  if (
    !settings.coderModelStandard &&
    allowlist.standard === "default" &&
    allowlist.cheap
  ) {
    allowlist.standard = allowlist.cheap;
  }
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
    await journalCoderModel({
      ...(input.ticketId ? { ticketId: input.ticketId } : {}),
      reason: "cursor-account-default",
    });
    return { modelReason: "cursor-account-default" };
  }

  const catalog = buildCoderModelCatalog({
    models: discovered.models,
    pinned: {
      ...(settings.coderModelCheap ? { cheap: settings.coderModelCheap } : {}),
      ...(settings.coderModelStandard
        ? { standard: settings.coderModelStandard }
        : {}),
      ...(settings.coderModelStrong
        ? { strong: settings.coderModelStrong }
        : {}),
    },
  });
  const history = input.ticketId
    ? (await memory.listJobs())
        .filter((job) => job.ticketId === input.ticketId && job.modelId)
        .slice(-8)
        .map((job) => `${job.modelId} → ${job.status}`)
    : [];

  const modelPick = await input.judge.chooseCoderModel({
    text: input.text,
    priority: input.notifyPriority,
    allowlist,
    defaultBand: settings.coderModelDefaultBand,
    ...(catalog.length > 0 ? { catalog } : {}),
    ...(history.length > 0 ? { history } : {}),
  });

  let { band, modelId, reason } = modelPick;
  if (band === "strong" && input.ticketId) {
    const spent = (await getTicketSpend(input.ticketId))?.cursorUsd ?? 0;
    const fallback = allowlist.standard ?? allowlist.cheap;
    if (spent >= STRONG_MODEL_TICKET_CEILING_USD && fallback) {
      band = allowlist.standard ? "standard" : "cheap";
      modelId = fallback;
      reason = `${reason}; strong skipped — ticket already spent $${spent.toFixed(2)} (ceiling $${STRONG_MODEL_TICKET_CEILING_USD})`;
    }
  }

  log.info("job", "Judge picked a coder model", {
    ticket: input.who,
    band,
    modelId,
    reason,
  });
  await journalCoderModel({
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
    ...(modelId ? { modelId } : {}),
    band,
    reason,
  });
  return {
    modelId,
    modelBand: band,
    modelReason: reason,
  };
}

async function journalCoderModel(input: {
  ticketId?: string;
  modelId?: string;
  band?: CoderModelBand;
  reason: string;
}): Promise<void> {
  await recordJournal({
    kind: "coder_model",
    stage: "classify",
    ...(input.ticketId ? { ticketId: input.ticketId } : {}),
    fields: {
      ...(input.modelId ? { modelId: input.modelId } : {}),
      ...(input.band ? { band: input.band } : {}),
      reason: input.reason,
    },
  });
}
