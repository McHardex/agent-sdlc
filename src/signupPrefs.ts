/**
 * Signup CTA preferences — schema, validation, and thin .data read/write
 * (GH-47 layers 1–2). Operator UI wiring lands in layer 3.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { getActive, workspaceDir } from "./workspace.ts";

/** Allowed CTA color tokens for signup. */
export const SIGNUP_CTA_COLORS = ["brand blue"] as const;

export type SignupCtaColor = (typeof SIGNUP_CTA_COLORS)[number];

/** CSS hook for operator UI — maps validated tokens to surface classes. */
export function signupCtaColorClass(ctaColor: SignupCtaColor): string {
  if (ctaColor === "brand blue") return "brand-blue";
  return "brand-blue";
}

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

function prefsPath(workspaceId: string) {
  return path.join(workspaceDir(workspaceId), "signupPrefs.json");
}

/**
 * Read validated SignupPrefs for the active workspace.
 * Missing or corrupt file → empty state resolved to {@link DEFAULT_SIGNUP_PREFS}.
 * Does not throw; safe for operator / boot-adjacent callers.
 */
export async function loadSignupPrefs(): Promise<SignupPrefs> {
  const { workspaceId } = await getActive();
  try {
    const raw = await readFile(prefsPath(workspaceId), "utf8");
    const parsed = safeParseSignupPrefs(JSON.parse(raw));
    if (parsed.success) return parsed.data;
    return { ...DEFAULT_SIGNUP_PREFS };
  } catch {
    return { ...DEFAULT_SIGNUP_PREFS };
  }
}

/**
 * Validate and persist SignupPrefs for the active workspace.
 * Throws ZodError when input is invalid. Atomic write under `.data/workspaces/…`.
 * Exported for the operator path (layer 3); unused by plane boot today.
 */
export async function saveSignupPrefs(input: unknown): Promise<SignupPrefs> {
  const prefs = parseSignupPrefs(input);
  const { workspaceId } = await getActive();
  const file = prefsPath(workspaceId);
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(prefs, null, 2));
  await rename(tmp, file);
  return prefs;
}

/**
 * In-memory SignupPrefs store for tests / callers that skip disk.
 * Starts empty (defaults); same validate-on-write contract as the file helper.
 */
export function createMemorySignupPrefsStore(initial?: SignupPrefs) {
  let current: SignupPrefs = { ...(initial ?? DEFAULT_SIGNUP_PREFS) };
  return {
    async load(): Promise<SignupPrefs> {
      return { ...current };
    },
    async save(input: unknown): Promise<SignupPrefs> {
      current = parseSignupPrefs(input);
      return { ...current };
    },
  };
}
