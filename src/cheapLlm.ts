/**
 * Cheap Google Gemini for manager prose + structured understanding.
 * Free-form Telegram chat is understood here first; Jev stays for ticket/CI classify.
 */
import { createGoogleGenerativeAI, google as googleNs } from "@ai-sdk/google";
import { generateObject, generateText, transcribe } from "ai";
import type { z } from "zod";
import { log } from "./log.ts";

/** Prefer lite; fall over to flash when lite is capacity-throttled. */
const CHAT_MODELS = [
  process.env.CHEAP_LLM_MODEL?.trim() || "gemini-3.1-flash-lite",
  // Lite often capacity-throttles; Flash is the next supported step up.
  process.env.CHEAP_LLM_FALLBACK_MODEL?.trim() || "gemini-3.8-flash",
].filter((m, i, arr) => m && arr.indexOf(m) === i);

const DEFAULT_TRANSCRIBE_MODEL = "gemini-3.5-transcribe";
/** Per-model hard cap — Telegram inbox must not stall for minutes. */
const PER_MODEL_TIMEOUT_MS = Number(
  process.env.CHEAP_LLM_TIMEOUT_MS?.trim() || 12_000,
);

function googleApiKey(): string | undefined {
  return process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() || undefined;
}

export function canUseCheapLlm(): boolean {
  return Boolean(googleApiKey());
}

function client() {
  const apiKey = googleApiKey();
  if (!apiKey) {
    throw new Error(
      "GOOGLE_GENERATIVE_AI_API_KEY is required for brief answers / voice notes",
    );
  }
  return createGoogleGenerativeAI({ apiKey });
}

function isBusyError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return /high demand|try again later|429|resource.?exhausted|unavailable|overloaded|timed out|timeout/i.test(
    msg,
  );
}

async function withTimeout<T>(
  ms: number,
  label: string,
  run: () => Promise<T>,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      run(),
      new Promise<T>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${label} timed out after ${ms}ms`)),
          ms,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Try each model once with SDK retries off + hard timeout.
 * On capacity/timeout, flip to the next model immediately.
 */
async function withModelFailover<T>(
  label: string,
  run: (modelId: string) => Promise<T>,
): Promise<{ value: T; modelId: string }> {
  let last: unknown;
  for (const modelId of CHAT_MODELS) {
    try {
      const value = await withTimeout(
        PER_MODEL_TIMEOUT_MS,
        `${label}:${modelId}`,
        () => run(modelId),
      );
      return { value, modelId };
    } catch (error) {
      last = error;
      if (!isBusyError(error)) break;
      log.warn("cheap-llm", `${label} busy — trying next model`, {
        modelId,
        next: CHAT_MODELS[CHAT_MODELS.indexOf(modelId) + 1] ?? null,
        err: error instanceof Error ? error.message : String(error),
      });
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

/** Short, structured chat completion for operators. */
export async function cheapChat(input: {
  system: string;
  user: string;
  maxOutputTokens?: number;
}): Promise<string> {
  const google = client();
  const { value: text, modelId } = await withModelFailover(
    "chat",
    async (modelId) => {
      const { text } = await generateText({
        model: google(modelId),
        system: input.system,
        prompt: input.user,
        maxOutputTokens: input.maxOutputTokens ?? 700,
        maxRetries: 0,
      });
      const out = text.trim();
      if (!out) throw new Error("Cheap LLM returned empty text");
      return out;
    },
  );
  log.info("cheap-llm", "Chat completion", {
    model: modelId,
    chars: text.length,
  });
  return text;
}

/** Structured understand step — open-ended asks before any fixed router. */
export async function cheapObject<T extends z.ZodType>(input: {
  system: string;
  user: string;
  schema: T;
}): Promise<z.infer<T>> {
  const google = client();
  const { value: object, modelId } = await withModelFailover(
    "understand",
    async (modelId) => {
      const { object } = await generateObject({
        model: google(modelId),
        system: input.system,
        prompt: input.user,
        schema: input.schema,
        maxRetries: 0,
      });
      return object;
    },
  );
  log.info("cheap-llm", "Structured understand", {
    model: modelId,
  });
  return object;
}

/** Transcribe Telegram voice (ogg/opus) or other short audio. */
export async function cheapTranscribe(input: {
  audio: Uint8Array | Buffer;
  mediaType?: string;
}): Promise<string> {
  const apiKey = googleApiKey();
  if (!apiKey) {
    throw new Error(
      "GOOGLE_GENERATIVE_AI_API_KEY is required to transcribe voice notes",
    );
  }
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = apiKey;

  const text = await withTimeout(PER_MODEL_TIMEOUT_MS, "transcribe", async () => {
    const result = await transcribe({
      model: googleNs.transcription(DEFAULT_TRANSCRIBE_MODEL),
      audio: input.audio,
      maxRetries: 0,
    });
    const out = result.text.trim();
    if (!out) throw new Error("Voice transcription was empty");
    return out;
  });
  log.info("cheap-llm", "Transcribed voice", {
    model: DEFAULT_TRANSCRIBE_MODEL,
    chars: text.length,
  });
  return text;
}
