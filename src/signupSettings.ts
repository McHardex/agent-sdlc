/**
 * Signup settings — typed shape, .data read/write, and operator/factory display
 * helpers (GH-42). Plane boot does not call these helpers.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { getActive, workspaceDir } from "./workspace.ts";

export const SignupSettingsSchema = z.object({
  enabled: z.boolean(),
  requireEmailVerify: z.boolean(),
  defaultPlanId: z.string(),
});

export type SignupSettings = z.infer<typeof SignupSettingsSchema>;

/** Ticket label for the operator / factory surface (GH-42). */
export const SIGNUP_SETTINGS_LABEL = "signup settings";

/** Safe defaults for an unset signup-settings document. */
export const DEFAULT_SIGNUP_SETTINGS: SignupSettings = {
  enabled: false,
  requireEmailVerify: false,
  defaultPlanId: "",
};

/**
 * One-line summary for operator GUI / factory status.
 * Uses ticket field names only — no invented product copy.
 */
export function formatSignupSettingsLine(settings: SignupSettings): string {
  const plan = settings.defaultPlanId.trim() || "—";
  return `enabled=${settings.enabled} requireEmailVerify=${settings.requireEmailVerify} defaultPlanId=${plan}`;
}

/** Parse and validate signup settings; throws ZodError on invalid input. */
export function parseSignupSettings(input: unknown): SignupSettings {
  return SignupSettingsSchema.parse(input);
}

/** Soft-parse: returns null when input is missing or invalid. */
export function tryParseSignupSettings(input: unknown): SignupSettings | null {
  const result = SignupSettingsSchema.safeParse(input);
  return result.success ? result.data : null;
}

/** Non-throwing validate; returns success + data or error. */
export function safeParseSignupSettings(input: unknown) {
  return SignupSettingsSchema.safeParse(input);
}

/** Type guard for SignupSettings. */
export function isValidSignupSettings(input: unknown): input is SignupSettings {
  return SignupSettingsSchema.safeParse(input).success;
}

function settingsPath(workspaceId: string) {
  return path.join(workspaceDir(workspaceId), "signupSettings.json");
}

/**
 * Read validated SignupSettings for the active workspace.
 * Missing or corrupt file → empty state resolved to {@link DEFAULT_SIGNUP_SETTINGS}.
 * Does not throw; safe for operator / boot-adjacent callers.
 */
export async function loadSignupSettings(): Promise<SignupSettings> {
  const { workspaceId } = await getActive();
  try {
    const raw = await readFile(settingsPath(workspaceId), "utf8");
    const parsed = safeParseSignupSettings(JSON.parse(raw));
    if (parsed.success) return parsed.data;
    return { ...DEFAULT_SIGNUP_SETTINGS };
  } catch {
    return { ...DEFAULT_SIGNUP_SETTINGS };
  }
}

/**
 * Validate and persist SignupSettings for the active workspace.
 * Throws ZodError when input is invalid. Atomic write under `.data/workspaces/…`.
 * Operator PUT /api/operator/signup-settings calls this; unused by plane boot.
 */
export async function saveSignupSettings(
  input: unknown,
): Promise<SignupSettings> {
  const settings = parseSignupSettings(input);
  const { workspaceId } = await getActive();
  const file = settingsPath(workspaceId);
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(settings, null, 2));
  await rename(tmp, file);
  return settings;
}

/**
 * In-memory SignupSettings store for tests / callers that skip disk.
 * Starts at defaults; same validate-on-write contract as the file helper.
 */
export function createMemorySignupSettingsStore(initial?: SignupSettings) {
  let current: SignupSettings = { ...(initial ?? DEFAULT_SIGNUP_SETTINGS) };
  return {
    async load(): Promise<SignupSettings> {
      return { ...current };
    },
    async save(input: unknown): Promise<SignupSettings> {
      current = parseSignupSettings(input);
      return { ...current };
    },
  };
}
