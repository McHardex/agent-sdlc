/**
 * Manager LLM — Cursor SDK local Agent.prompt with tools disabled (text/JSON only).
 * Used for stack plan, grill, quality gate, and brief chat — not product coding.
 * Same vendor + API key family as the Cloud Agents coder. Voice STT uses Gemini separately.
 */
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Agent, JsonlLocalAgentStore, readOnlyFs, tempFs } from "@cursor/sdk";
import type { FileSystem, SettingSource } from "@cursor/sdk";
import type { z } from "zod";
import { log } from "./log.ts";
import { getEffectiveSettings } from "./workspace.ts";
import { discoverCloudAgentCoderModelAllowlist } from "./cloudAgentCoderModels.ts";

const ASK_TIMEOUT_MS = Number(
  process.env.MANAGER_LLM_TIMEOUT_MS?.trim() || 45_000,
);

let warmPromise: Promise<void> | null = null;
let scratchCwd: string | null = null;
let cachedModelId: string | null = null;

export type ManagerLlmPort = {
  chat: (input: {
    system: string;
    user: string;
    maxOutputTokens?: number;
  }) => Promise<string>;
  object: <T extends z.ZodType>(input: {
    system: string;
    user: string;
    schema: T;
  }) => Promise<z.infer<T>>;
};

async function resolveApiKey(explicit?: string): Promise<string> {
  const fromArg = explicit?.trim();
  if (fromArg) return fromArg;
  const settings = await getEffectiveSettings();
  const key =
    settings.cloudAgentCoderApiKey.trim() ||
    process.env.CLOUD_AGENT_CODER_API_KEY?.trim() ||
    "";
  if (!key) {
    throw new Error(
      "CLOUD_AGENT_CODER_API_KEY required for Manager LLM (same Cursor key as Cloud Agent Coder)",
    );
  }
  return key;
}
async function resolveModelId(apiKey: string): Promise<string> {
  const env = process.env.MANAGER_LLM_MODEL?.trim();
  if (env) return env;
  if (cachedModelId) return cachedModelId;
  const { allowlist, models } = await discoverCloudAgentCoderModelAllowlist({
    apiKey,
  });
  // IDE label "Composer 2.5 Fast" is `composer-2.5` on the Cloud Agents model list.
  const fast =
    models.find((m) => m.id === "composer-2.5-fast") ??
    models.find((m) => m.id === "composer-2.5") ??
    models.find((m) => /composer-2\.5/i.test(m.id));
  cachedModelId = fast?.id || allowlist.cheap || "composer-2.5";
  return cachedModelId;
}

const agentsMdPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "AGENTS.md",
);

/** Current map, or null when the file is missing or empty. */
export async function readManagerAgentsMd(): Promise<string | null> {
  try {
    const text = await readFile(agentsMdPath, "utf8");
    return text.trim() ? text : null;
  } catch {
    return null;
  }
}

/**
 * The only tree the manager model sees. Cursor loads `/AGENTS.md` as the
 * project rule when `settingSources` includes `project`. Writes are refused.
 * Host files, rules, and hooks stay out.
 */
export async function managerProjectFs(): Promise<FileSystem> {
  const text = await readManagerAgentsMd();
  if (!text) {
    log.warn("manager-llm", "AGENTS.md missing — manager ask has no project map");
  }
  return readOnlyFs(tempFs(text ? { "/AGENTS.md": text } : {}));
}

/** Local session for every manager ask: project rules on, host repo off. */
export function managerAskLocal(cwd: string): {
  cwd: string;
  store: JsonlLocalAgentStore;
  settingSources: SettingSource[];
  reportedWorkspacePath: string;
  fs: () => Promise<FileSystem>;
} {
  return {
    cwd,
    store: new JsonlLocalAgentStore(path.join(cwd, "store")),
    settingSources: ["project"],
    reportedWorkspacePath: "/",
    fs: () => managerProjectFs(),
  };
}

async function scratchDir(): Promise<string> {
  if (scratchCwd) return scratchCwd;
  scratchCwd = await mkdtemp(path.join(tmpdir(), "agent-sdlc-ask-"));
  return scratchCwd;
}

function withTimeout<T>(ms: number, label: string, run: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    run(),
    new Promise<T>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`${label} timed out after ${ms}ms`)),
        ms,
      );
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = fence?.[1]?.trim() || trimmed;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start >= 0 && end > start) {
    return JSON.parse(raw.slice(start, end + 1));
  }
  const a0 = raw.indexOf("[");
  const a1 = raw.lastIndexOf("]");
  if (a0 >= 0 && a1 > a0) {
    return JSON.parse(raw.slice(a0, a1 + 1));
  }
  return JSON.parse(raw);
}

async function askOnce(input: {
  apiKey: string;
  modelId: string;
  prompt: string;
}): Promise<string> {
  const cwd = await scratchDir();
  const result = await withTimeout(ASK_TIMEOUT_MS, "manager-llm", () =>
    Agent.prompt(input.prompt, {
      apiKey: input.apiKey,
      model: { id: input.modelId },
      // Text-only: no shell/read/edit — Ask-shaped, not a coding agent.
      tools: [],
      local: managerAskLocal(cwd),
    }),
  );

  if (result.status === "error") {
    throw new Error(result.error?.message || "manager Ask run failed");
  }
  const text = result.result?.trim();
  if (!text) throw new Error("manager Ask returned empty text");
  return text;
}

/**
 * Load local executor once at plane boot (no model charge).
 * Safe to call repeatedly.
 */
export async function warmManagerLlm(apiKey?: string): Promise<void> {
  if (warmPromise) return warmPromise;
  warmPromise = (async () => {
    try {
      const key = await resolveApiKey(apiKey);
      await scratchDir();
      // Touch model list + dynamic import path by resolving model id.
      await resolveModelId(key);
      // Force local executor module load without a billed prompt when possible:
      // create+dispose a no-tools agent handle.
      const cwd = await scratchDir();
      const agent = await Agent.create({
        apiKey: key,
        model: { id: await resolveModelId(key) },
        tools: [],
        local: managerAskLocal(cwd),
      });
      await agent[Symbol.asyncDispose]?.().catch(() => undefined);
      log.info("manager-llm", "Warmed Cursor local Ask executor", {
        model: cachedModelId,
      });
    } catch (error) {
      // Don't fail boot — first real ask will surface the error.
      warmPromise = null;
      log.warn("manager-llm", "Warm failed — will retry on first ask", {
        err: error instanceof Error ? error.message : String(error),
      });
    }
  })();
  return warmPromise;
}

export async function managerLlmChat(input: {
  system: string;
  user: string;
  maxOutputTokens?: number;
  apiKey?: string;
}): Promise<string> {
  const apiKey = await resolveApiKey(input.apiKey);
  const modelId = await resolveModelId(apiKey);
  const prompt = [
    input.system.trim(),
    "",
    "---",
    "",
    input.user.trim(),
    "",
    "Respond with the answer only. No tools. No preamble about being an AI.",
  ].join("\n");

  const text = await askOnce({ apiKey, modelId, prompt });
  log.info("manager-llm", "Chat completion", {
    model: modelId,
    chars: text.length,
  });
  return text;
}

export async function managerLlmObject<T extends z.ZodType>(input: {
  system: string;
  user: string;
  schema: T;
  apiKey?: string;
}): Promise<z.infer<T>> {
  const apiKey = await resolveApiKey(input.apiKey);
  const modelId = await resolveModelId(apiKey);
  const shapeHint = JSON.stringify(input.schema.toJSONSchema?.() ?? { note: "follow schema in system" });
  const prompt = [
    input.system.trim(),
    "",
    "Return ONLY valid JSON matching the required schema. No markdown fences unless necessary. No tools.",
    `Schema hint: ${shapeHint.slice(0, 4000)}`,
    "",
    "---",
    "",
    input.user.trim(),
  ].join("\n");

  const text = await askOnce({ apiKey, modelId, prompt });
  const parsed = extractJson(text);
  const object = input.schema.parse(parsed);
  log.info("manager-llm", "Structured object", { model: modelId });
  return object;
}

export function createManagerLlm(apiKey?: string): ManagerLlmPort {
  return {
    chat: (input) => managerLlmChat({ ...input, ...(apiKey ? { apiKey } : {}) }),
    object: (input) =>
      managerLlmObject({ ...input, ...(apiKey ? { apiKey } : {}) }),
  };
}

/** True when a Cursor key is available for Ask. */
export async function canUseManagerLlm(): Promise<boolean> {
  try {
    await resolveApiKey();
    return true;
  } catch {
    return false;
  }
}
