/**
 * Voice speech-to-text for inbox notes (Telegram voice/audio).
 * Today: Google Gemini via AI Studio (`VOICE_STT_API_KEY`) — swappable adapter.
 * Brief/idle chat understand uses Manager LLM, not this module.
 */
import { createGoogleGenerativeAI, google as googleNs } from "@ai-sdk/google";
import { generateObject, generateText, transcribe } from "ai";
import type { z } from "zod";
import { log } from "./log.ts";

/** Prefer lite; fall over to flash when lite is capacity-throttled. */
const CHAT_MODELS = [
  process.env.VOICE_STT_MODEL?.trim() || "gemini-3.1-flash-lite",
  process.env.VOICE_STT_FALLBACK_MODEL?.trim() || "gemini-3.8-flash",
].filter((m, i, arr) => m && arr.indexOf(m) === i);

const DEFAULT_TRANSCRIBE_MODEL =
  process.env.VOICE_STT_TRANSCRIBE_MODEL?.trim() || "gemini-3.5-transcribe";
/** Per-model hard cap — Telegram inbox must not stall for minutes. */
const PER_MODEL_TIMEOUT_MS = Number(
  process.env.VOICE_STT_TIMEOUT_MS?.trim() || 12_000,
);

function voiceSttApiKey(): string | undefined {
  return process.env.VOICE_STT_API_KEY?.trim() || undefined;
}

export function canUseVoiceStt(): boolean {
  return Boolean(voiceSttApiKey());
}

function client() {
  const apiKey = voiceSttApiKey();
  if (!apiKey) {
    throw new Error(
      "VOICE_STT_API_KEY is required for voice notes (today: Google Gemini AI Studio)",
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
      log.warn("voice-stt", `${label} busy — trying next model`, {
        modelId,
        next: CHAT_MODELS[CHAT_MODELS.indexOf(modelId) + 1] ?? null,
        err: error instanceof Error ? error.message : String(error),
      });
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

/** Short chat completion via today's Gemini adapter (rarely used; STT is the main path). */
export async function voiceSttChat(input: {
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
      if (!out) throw new Error("Voice STT chat returned empty text");
      return out;
    },
  );
  log.info("voice-stt", "Chat completion", {
    model: modelId,
    chars: text.length,
  });
  return text;
}

/** Structured understand via today's Gemini adapter (unused by inbox; kept for swap tests). */
export async function voiceSttObject<T extends z.ZodType>(input: {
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
  log.info("voice-stt", "Structured understand", {
    model: modelId,
  });
  return object;
}

/**
 * Prefer dedicated Gemini transcribe model; on 503/unavailable fall back to a
 * Flash multimodal generateText pass (works with keys that can call Gemini
 * generateContent but not the Interactions transcription endpoint).
 */
async function transcribeViaDedicatedModel(input: {
  audio: Uint8Array | Buffer;
  mediaType?: string;
}): Promise<string> {
  const result = await withTimeout(PER_MODEL_TIMEOUT_MS, "transcribe", async () => {
    const out = await transcribe({
      model: googleNs.transcription(DEFAULT_TRANSCRIBE_MODEL),
      audio: input.audio,
      ...(input.mediaType ? { mediaType: input.mediaType } : {}),
      maxRetries: 0,
    });
    const text = out.text.trim();
    if (!text) throw new Error("Voice transcription was empty");
    return text;
  });
  log.info("voice-stt", "Transcribed voice", {
    model: DEFAULT_TRANSCRIBE_MODEL,
    chars: result.length,
  });
  return result;
}

async function transcribeViaFlashFallback(input: {
  audio: Uint8Array | Buffer;
  mediaType?: string;
}): Promise<string> {
  const google = client();
  const mediaType = input.mediaType?.trim() || "audio/ogg";
  const { value: text, modelId } = await withModelFailover(
    "transcribe-fallback",
    async (modelId) => {
      const { text } = await generateText({
        model: google(modelId),
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: "Transcribe this voice note verbatim. Reply with only the spoken words. If there is no speech, reply EMPTY.",
              },
              {
                type: "file",
                data: input.audio,
                mediaType,
              },
            ],
          },
        ],
        maxRetries: 0,
      });
      const out = text.trim();
      if (!out) throw new Error("Voice transcription fallback returned empty text");
      if (/^EMPTY$/i.test(out)) {
        throw new Error("Voice transcription fallback heard no speech");
      }
      return out;
    },
  );
  log.info("voice-stt", "Transcribed voice via Flash fallback", {
    model: modelId,
    chars: text.length,
  });
  return text;
}

/** Transcribe Telegram voice (ogg/opus) or other short audio. Today: Gemini. */
export async function transcribeVoice(input: {
  audio: Uint8Array | Buffer;
  mediaType?: string;
}): Promise<string> {
  const apiKey = voiceSttApiKey();
  if (!apiKey) {
    throw new Error(
      "VOICE_STT_API_KEY is required to transcribe voice notes (today: Google Gemini AI Studio)",
    );
  }
  // @ai-sdk/google transcription() reads this SDK env slot; our plug key is VOICE_STT_API_KEY.
  // Set only for the dedicated-transcribe call, then restore.
  const prevGoogleKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = apiKey;
  try {
    try {
      return await transcribeViaDedicatedModel(input);
    } catch (error) {
      if (!isBusyError(error)) throw error;
      log.warn("voice-stt", "Dedicated transcribe unavailable — Flash fallback", {
        model: DEFAULT_TRANSCRIBE_MODEL,
        err: error instanceof Error ? error.message : String(error),
      });
      return await transcribeViaFlashFallback(input);
    }
  } finally {
    if (prevGoogleKey === undefined) {
      delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    } else {
      process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevGoogleKey;
    }
  }
}
