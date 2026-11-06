/**
 * Download + transcribe Telegram voice notes for the inbox.
 * STT uses Voice STT (`voiceStt.ts`; today Google Gemini AI Studio) — independent of Manager LLM.
 */
import { transcribeVoice, canUseVoiceStt } from "./voiceStt.ts";
import { log } from "./log.ts";

type TelegramFileRef = {
  file_id: string;
  duration?: number;
  mime_type?: string;
};

export type TelegramMessageMedia = {
  text?: string;
  voice?: TelegramFileRef;
  audio?: TelegramFileRef & { title?: string };
  video_note?: TelegramFileRef;
};

export async function resolveTelegramMessageText(input: {
  botToken: string;
  message: TelegramMessageMedia;
}): Promise<{ text: string; via: "text" | "voice" } | null> {
  const plain = input.message.text?.trim();
  if (plain) return { text: plain, via: "text" };

  const media =
    input.message.voice ?? input.message.audio ?? input.message.video_note;
  if (!media?.file_id) return null;

  if (!canUseVoiceStt()) {
    throw new Error(
      "Voice notes need VOICE_STT_API_KEY (not set) — type the message for now.",
    );
  }

  const filePath = await telegramFilePath(input.botToken, media.file_id);
  const audio = await downloadTelegramFile(input.botToken, filePath);
  const text = await transcribeVoice({
    audio,
    mediaType: media.mime_type ?? "audio/ogg",
  });
  log.info("telegram-voice", "Voice note transcribed", {
    chars: text.length,
    duration: media.duration ?? null,
  });
  return { text, via: "voice" };
}

async function telegramFilePath(
  botToken: string,
  fileId: string,
): Promise<string> {
  const res = await fetch(
    `https://api.telegram.org/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`,
    { signal: AbortSignal.timeout(15_000) },
  );
  if (!res.ok) {
    throw new Error(`Telegram getFile failed (${res.status})`);
  }
  const data = (await res.json()) as {
    ok?: boolean;
    result?: { file_path?: string };
  };
  const filePath = data.result?.file_path;
  if (!data.ok || !filePath) {
    throw new Error("Telegram getFile returned no path");
  }
  return filePath;
}

async function downloadTelegramFile(
  botToken: string,
  filePath: string,
): Promise<Buffer> {
  const res = await fetch(
    `https://api.telegram.org/file/bot${botToken}/${filePath}`,
    { signal: AbortSignal.timeout(30_000) },
  );
  if (!res.ok) {
    throw new Error(`Telegram file download failed (${res.status})`);
  }
  return Buffer.from(await res.arrayBuffer());
}
