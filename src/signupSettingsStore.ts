/**
 * Signup settings persistence — validated read/write under `.data` (GH-42 layer 2).
 * Operator GUI reads/writes via getSignupSettings / setSignupSettings (layer 3).
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  DEFAULT_SIGNUP_SETTINGS,
  parseSignupSettings,
  type SignupSettings,
} from "./signupSettings.ts";
import { dataRoot } from "./workspace.ts";

const STORE_FILENAME = "signup-settings.json";

/** Absolute path to the signup-settings JSON file (respects AGENT_SDLC_DATA_DIR). */
export function signupSettingsPath(): string {
  return path.join(dataRoot(), STORE_FILENAME);
}

async function writeValidated(settings: SignupSettings): Promise<void> {
  const file = signupSettingsPath();
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(settings, null, 2));
  await rename(tmp, file);
}

/**
 * Load signup settings from `.data/signup-settings.json`.
 * Missing file → DEFAULT_SIGNUP_SETTINGS. Present but invalid → throws.
 */
export async function loadSignupSettings(): Promise<SignupSettings> {
  let raw: string;
  try {
    raw = await readFile(signupSettingsPath(), "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") {
      return { ...DEFAULT_SIGNUP_SETTINGS };
    }
    throw err;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("signup settings file is not valid JSON");
  }
  return parseSignupSettings(parsed);
}

/**
 * Validate and persist signup settings. Rejects invalid input (throws ZodError).
 * Returns the validated settings that were written.
 */
export async function saveSignupSettings(
  input: unknown,
): Promise<SignupSettings> {
  const settings = parseSignupSettings(input);
  await writeValidated(settings);
  return settings;
}

/**
 * Public operator-facing API: read current settings (defaults if unset).
 * Layer 3 can call this from the operator path without inventing storage.
 */
export async function getSignupSettings(): Promise<SignupSettings> {
  return loadSignupSettings();
}

/**
 * Public operator-facing API: write settings after model validation.
 */
export async function setSignupSettings(
  input: unknown,
): Promise<SignupSettings> {
  return saveSignupSettings(input);
}
