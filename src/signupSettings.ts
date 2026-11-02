/**
 * Signup settings — schema / persistence shape only (GH-42 layer 1).
 * Read/write helpers and operator UI land in later stack layers.
 */
import { z } from "zod";

export const SignupSettingsSchema = z.object({
  enabled: z.boolean(),
  requireEmailVerify: z.boolean(),
  defaultPlanId: z
    .string()
    .trim()
    .min(1, "defaultPlanId is required")
    .max(128, "defaultPlanId is too long"),
});

export type SignupSettings = z.infer<typeof SignupSettingsSchema>;

/** Boring stress defaults — not a product decision; discard with GH-42. */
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
