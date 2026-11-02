/**
 * Signup settings — persist shape / contract only (GH-42 layer 1).
 * Read/write helpers and validation land in layer 2; operator UI in layer 3.
 */
import { z } from "zod";

/** Zod schema for the persisted SignupSettings shape. */
export const SignupSettingsSchema = z.object({
  enabled: z.boolean(),
  requireEmailVerify: z.boolean(),
  defaultPlanId: z.string(),
});

export type SignupSettings = z.infer<typeof SignupSettingsSchema>;

/** Safe empty defaults for an unset signup-settings document. */
export const DEFAULT_SIGNUP_SETTINGS = {
  enabled: false,
  requireEmailVerify: false,
  defaultPlanId: "",
} as const satisfies SignupSettings;
