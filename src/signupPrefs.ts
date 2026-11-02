/**
 * Signup CTA preferences — schema and validation only (GH-47 layer 1).
 * Persistence and UI wiring land in later stack layers.
 */
import { z } from "zod";

/** Allowed CTA color tokens for signup. */
export const SIGNUP_CTA_COLORS = ["brand blue"] as const;

export type SignupCtaColor = (typeof SIGNUP_CTA_COLORS)[number];

export const SignupPrefsSchema = z.object({
  ctaColor: z
    .string()
    .trim()
    .min(1, "ctaColor is required")
    .refine(
      (value): value is SignupCtaColor =>
        (SIGNUP_CTA_COLORS as readonly string[]).includes(value),
      { message: 'ctaColor must be a known brand token (e.g. "brand blue")' },
    ),
  ctaLabel: z
    .string()
    .trim()
    .min(1, "ctaLabel is required")
    .max(64, "ctaLabel is too long"),
});

export type SignupPrefs = z.infer<typeof SignupPrefsSchema>;

/** Human-confirmed defaults from the GH-47 grill (Telegram). */
export const DEFAULT_SIGNUP_PREFS = {
  ctaColor: "brand blue",
  ctaLabel: "Sign up",
} as const satisfies SignupPrefs;

/** Parse and validate signup prefs; throws ZodError on invalid input. */
export function parseSignupPrefs(input: unknown): SignupPrefs {
  return SignupPrefsSchema.parse(input);
}

/** Non-throwing validate; returns success + data or error. */
export function safeParseSignupPrefs(input: unknown) {
  return SignupPrefsSchema.safeParse(input);
}

/** Type guard for SignupPrefs. */
export function isValidSignupPrefs(input: unknown): input is SignupPrefs {
  return SignupPrefsSchema.safeParse(input).success;
}
