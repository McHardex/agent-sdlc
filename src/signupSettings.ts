/**
 * Signup settings — persistence shape and validation only (GH-42 layer 1).
 * Storage I/O, operator wiring, and UI land in later stack layers.
 */
import { z } from "zod";

/** Max length for a persisted plan id token. */
export const DEFAULT_PLAN_ID_MAX_LENGTH = 64;

/**
 * On-disk filename under `.data` (or AGENT_SDLC_DATA_DIR).
 * Layer 2 owns read/write against this path.
 */
export const SIGNUP_SETTINGS_FILENAME = "signup-settings.json";

export const SignupSettingsSchema = z.object({
  /** When false, public signup is closed. */
  enabled: z.boolean(),
  /** When true, new accounts must verify email before activation. */
  requireEmailVerify: z.boolean(),
  /** Plan id assigned to new signups (trimmed non-empty string). */
  defaultPlanId: z
    .string()
    .trim()
    .min(1, "defaultPlanId is required")
    .max(DEFAULT_PLAN_ID_MAX_LENGTH, "defaultPlanId is too long"),
});

export type SignupSettings = z.infer<typeof SignupSettingsSchema>;

/** Safe boring defaults for the discardable GH-42 stress slice. */
export const DEFAULT_SIGNUP_SETTINGS = {
  enabled: false,
  requireEmailVerify: true,
  defaultPlanId: "free",
} as const satisfies SignupSettings;

/** Parse and validate signup settings; throws ZodError on invalid input. */
export function parseSignupSettings(input: unknown): SignupSettings {
  return SignupSettingsSchema.parse(input);
}

/** Non-throwing validate; returns success + data or error. */
export function safeParseSignupSettings(input: unknown) {
  return SignupSettingsSchema.safeParse(input);
}

/** Type guard for SignupSettings. */
export function isValidSignupSettings(
  input: unknown,
): input is SignupSettings {
  return SignupSettingsSchema.safeParse(input).success;
}
