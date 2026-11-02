/**
 * Signup settings — typed persistence shape only (GH-42 layer 1).
 * Read/write helpers and operator wiring land in later stack layers.
 */
import { z } from "zod";

export const SignupSettingsSchema = z.object({
  enabled: z.boolean(),
  requireEmailVerify: z.boolean(),
  defaultPlanId: z.string(),
});

export type SignupSettings = z.infer<typeof SignupSettingsSchema>;

/** Safe defaults for an unset signup-settings document. */
export const DEFAULT_SIGNUP_SETTINGS: SignupSettings = {
  enabled: false,
  requireEmailVerify: false,
  defaultPlanId: "",
};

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
