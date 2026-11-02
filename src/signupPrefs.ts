/**
 * Signup CTA preferences (GH-46 stress stack) — typed shape + workspace persistence.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { getActive, workspaceSignupPrefsPath } from "./workspace.ts";

export const SignupCtaColorSchema = z.enum(["brand_blue", "brand_green"]);
export type SignupCtaColor = z.infer<typeof SignupCtaColorSchema>;

export const SignupPrefsSchema = z.object({
  ctaColor: SignupCtaColorSchema,
  ctaLabel: z.string().trim().min(1).max(80).optional(),
});

export type SignupPrefs = z.infer<typeof SignupPrefsSchema>;

async function prefsFile(): Promise<string> {
  const { workspaceId } = await getActive();
  return workspaceSignupPrefsPath(workspaceId);
}

export function parseSignupPrefsFromHumanAnswer(text: string): SignupPrefs | null {
  const t = text.trim();
  if (!t) return null;

  const lower = t.toLowerCase();
  let ctaColor: SignupCtaColor | null = null;
  if (/\bbrand[_\s-]?green\b|\bgreen\b/.test(lower)) {
    ctaColor = "brand_green";
  }
  if (/\bbrand[_\s-]?blue\b|\bblue\b/.test(lower)) {
    ctaColor = "brand_blue";
  }
  if (ctaColor == null) return null;

  let ctaLabel: string | undefined;
  const labelMatch =
    t.match(/\blabel[:\s]+["']?([^"'\n,]+)/i) ??
    t.match(/["']([^"']{1,80})["']/);
  if (labelMatch?.[1]) {
    ctaLabel = labelMatch[1].trim();
  } else {
    const afterColor = t.match(
      /\b(?:brand[_\s-]?blue|brand[_\s-]?green|blue|green)\b[;,]?\s*(.+)$/i,
    );
    const tail = afterColor?.[1]?.trim();
    if (
      tail &&
      !/^(please|thanks|ok|okay|yes|yeah|sure)\b/i.test(tail) &&
      tail.length <= 80
    ) {
      ctaLabel = tail.replace(/[.!?]+$/, "").trim();
    }
  }

  const parsed = SignupPrefsSchema.safeParse({
    ctaColor,
    ...(ctaLabel ? { ctaLabel } : {}),
  });
  return parsed.success ? parsed.data : null;
}

export function taskMentionsSignupPrefs(text: string): boolean {
  return /\bSignupPrefs\b|signup\s+pref|signup\s+cta|button\s+color.*signup/i.test(
    text,
  );
}

export async function getSignupPrefs(): Promise<SignupPrefs | null> {
  try {
    const raw = await readFile(await prefsFile(), "utf8");
    const parsed = SignupPrefsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function setSignupPrefs(prefs: SignupPrefs): Promise<SignupPrefs> {
  const validated = SignupPrefsSchema.parse(prefs);
  const file = await prefsFile();
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(validated, null, 2));
  return validated;
}

export function formatSignupPrefsLine(prefs: SignupPrefs): string {
  const color =
    prefs.ctaColor === "brand_blue" ? "brand blue" : "brand green";
  if (prefs.ctaLabel) {
    return `Signup CTA: ${color} · "${prefs.ctaLabel}"`;
  }
  return `Signup CTA: ${color}`;
}

/** Persist grill answer when the open ticket is about signup prefs. */
export async function applySignupPrefsIfRelevant(input: {
  taskText: string;
  humanAnswer: string;
}): Promise<SignupPrefs | null> {
  if (!taskMentionsSignupPrefs(input.taskText)) return null;
  const parsed = parseSignupPrefsFromHumanAnswer(input.humanAnswer);
  if (!parsed) return null;
  return setSignupPrefs(parsed);
}
