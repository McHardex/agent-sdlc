/**
 * Signup settings — typed model + thin validated persistence.
 * Stress slice (GH-42): foundation for a later operator wiring layer.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { dataRoot } from "./workspace.ts";

export const SignupSettingsSchema = z.object({
  enabled: z.boolean(),
  requireEmailVerify: z.boolean(),
  defaultPlanId: z.string(),
});

export type SignupSettings = z.infer<typeof SignupSettingsSchema>;

export const DEFAULT_SIGNUP_SETTINGS: SignupSettings = {
  enabled: false,
  requireEmailVerify: false,
  defaultPlanId: "",
};

function signupSettingsPath(): string {
  return path.join(dataRoot(), "signup-settings.json");
}

/** Validate unknown input into SignupSettings; throws on invalid shape. */
export function parseSignupSettings(input: unknown): SignupSettings {
  return SignupSettingsSchema.parse(input);
}

/** Soft-parse: returns null when input is missing or invalid. */
export function tryParseSignupSettings(input: unknown): SignupSettings | null {
  const result = SignupSettingsSchema.safeParse(input);
  return result.success ? result.data : null;
}

/**
 * Read signup settings from `.data` (or AGENT_SDLC_DATA_DIR).
 * Missing / corrupt file → defaults (does not throw).
 */
export async function getSignupSettings(): Promise<SignupSettings> {
  try {
    const raw = await readFile(signupSettingsPath(), "utf8");
    const parsed = tryParseSignupSettings(JSON.parse(raw) as unknown);
    return parsed ?? { ...DEFAULT_SIGNUP_SETTINGS };
  } catch {
    return { ...DEFAULT_SIGNUP_SETTINGS };
  }
}

/**
 * Validate and persist signup settings. Rejects invalid shapes.
 * Operator / factory wiring can call this later.
 */
export async function setSignupSettings(
  input: unknown,
): Promise<SignupSettings> {
  const settings = parseSignupSettings(input);
  const file = signupSettingsPath();
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(settings, null, 2));
  await rename(tmp, file);
  return settings;
}
