/**
 * Cloud Agent Coder models — discover Cloud Agents models (GET /v1/models)
 * and map them into cheap / standard / strong bands for Judge.
 * Cloud Agent Coder is the hosted Cursor Cloud Agent that opens the pull request.
 */
import type { CoderModelBand } from "./judge.ts";
import { log } from "./log.ts";

export type CloudAgentModel = {
  id: string;
  displayName: string;
  description?: string;
};

type ModelsApiResponse = {
  items?: Array<{
    id?: string;
    displayName?: string;
    description?: string;
  }>;
};

/** Classify a model id/name into a cost/quality band. */
export function bandForModel(model: {
  id: string;
  displayName?: string;
}): CoderModelBand {
  const hay = `${model.id} ${model.displayName ?? ""}`.toLowerCase();
  if (
    /composer|haiku|flash|mini|nano|lite|fast/.test(hay) &&
    !/opus|sonnet|gpt-5|o3|o1/.test(hay)
  ) {
    return "cheap";
  }
  if (/opus|o3|o1|gpt-5\.|ultra|max/.test(hay)) {
    return "strong";
  }
  // Thinking / large context sonnets tend to cost more — still "strong" when
  // no opus is around; prefer them as strong candidates.
  if (/thinking|reason/.test(hay) && /sonnet|claude|gpt/.test(hay)) {
    return "strong";
  }
  return "standard";
}

/**
 * Pick one concrete model id per band from the account's available list.
 * Preference within a band: earlier list order from the API (Cursor's recommended order).
 */
export function allowlistFromModels(
  models: CloudAgentModel[],
): Partial<Record<CoderModelBand, string>> {
  const buckets: Record<CoderModelBand, string[]> = {
    cheap: [],
    standard: [],
    strong: [],
  };
  for (const model of models) {
    buckets[bandForModel(model)].push(model.id);
  }
  const out: Partial<Record<CoderModelBand, string>> = {};
  for (const band of ["cheap", "standard", "strong"] as const) {
    const id = buckets[band][0];
    if (id) out[band] = id;
  }
  // If a band is empty, fall back so Judge always has options when anything exists.
  const any = models[0]?.id;
  if (any) {
    out.cheap ??= out.standard ?? out.strong ?? any;
    out.standard ??= out.cheap ?? out.strong ?? any;
    out.strong ??= out.standard ?? out.cheap ?? any;
  }
  return out;
}

/**
 * Live discovery via Cloud Agents API.
 * Returns {} when the key is missing or the call fails — caller should omit model
 * and let Cursor use the account/team default.
 */
export async function discoverCloudAgentCoderModelAllowlist({
  apiKey,
  fetchImpl = fetch,
}: {
  apiKey: string;
  fetchImpl?: typeof fetch;
}): Promise<{
  allowlist: Partial<Record<CoderModelBand, string>>;
  models: CloudAgentModel[];
}> {
  const key = apiKey.trim();
  if (!key) return { allowlist: {}, models: [] };

  try {
    const res = await fetchImpl("https://api.cursor.com/v1/models", {
      headers: {
        Authorization: `Basic ${Buffer.from(`${key}:`).toString("base64")}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      log.warn("cloud-agent-coder", "Could not list Cloud Agents models", {
        status: res.status,
      });
      return { allowlist: {}, models: [] };
    }
    const data = (await res.json()) as ModelsApiResponse;
    const models: CloudAgentModel[] = (data.items ?? [])
      .filter((item) => Boolean(item.id?.trim()))
      .map((item) => ({
        id: item.id!.trim(),
        displayName: item.displayName?.trim() || item.id!.trim(),
        ...(item.description?.trim()
          ? { description: item.description.trim() }
          : {}),
      }));
    const allowlist = allowlistFromModels(models);
    log.info("cloud-agent-coder", "Discovered Cloud Agents models", {
      count: models.length,
      cheap: allowlist.cheap ?? null,
      standard: allowlist.standard ?? null,
      strong: allowlist.strong ?? null,
    });
    return { allowlist, models };
  } catch (error) {
    log.warn("cloud-agent-coder", "Could not list Cloud Agents models", {
      error: error instanceof Error ? error.message : String(error),
    });
    return { allowlist: {}, models: [] };
  }
}
