/**
 * Cheap Google Gemini for manager prose (brief Q&A, voice transcript).
 * Jev stays choice-only; this owns readable answers.
 */
import { createGoogleGenerativeAI, google as googleNs } from "@ai-sdk/google";
import { generateText, transcribe } from "ai";
import { log } from "./log.ts";

const DEFAULT_CHAT_MODEL = "gemini-3.1-flash-lite";
const DEFAULT_TRANSCRIBE_MODEL = "gemini-3.5-transcribe";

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

/** Short, structured chat completion for operators. */
export async function cheapChat(input: {
  system: string;
  user: string;
  maxOutputTokens?: number;
}): Promise<string> {
  const google = client();
  const { text } = await generateText({
    model: google(DEFAULT_CHAT_MODEL),
    system: input.system,
    prompt: input.user,
    maxOutputTokens: input.maxOutputTokens ?? 700,
  });
  const out = text.trim();
  if (!out) throw new Error("Cheap LLM returned empty text");
  log.info("cheap-llm", "Chat completion", {
    model: DEFAULT_CHAT_MODEL,
    chars: out.length,
  });
  return out;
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
  // Ensure the default google provider sees the key (transcription helper).
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = apiKey;

  const result = await transcribe({
    model: googleNs.transcription(DEFAULT_TRANSCRIBE_MODEL),
    audio: input.audio,
  });
  const text = result.text.trim();
  if (!text) throw new Error("Voice transcription was empty");
  log.info("cheap-llm", "Transcribed voice", {
    model: DEFAULT_TRANSCRIBE_MODEL,
    chars: text.length,
  });
  return text;
}
