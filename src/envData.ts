/**
 * Move a pre-split `.data/` (shared by dev and production) into this
 * process's own directory, once. The other environment is left untouched.
 */
import { mkdir, rename } from "node:fs/promises";
import path from "node:path";
import { isENOENT } from "./fsErrors.ts";
import { log } from "./log.ts";
import { dataRoot, runtimeEnv } from "./workspacePaths.ts";

const MOVABLE = [
  "active.json",
  "jobs.json",
  "budget.json",
  "review-seen.json",
  "last-notify.json",
  "telegram-offset.json",
  "workspaces",
];

async function exists(file: string): Promise<boolean> {
  try {
    const { access } = await import("node:fs/promises");
    await access(file);
    return true;
  } catch (error) {
    if (isENOENT(error)) return false;
    throw error;
  }
}

let pending: Promise<"moved" | "skipped"> | null = null;

/** Idempotent. Tests pass explicit directories; boot uses the real `.data`. */
export function ensureEnvDataLayout(): Promise<"moved" | "skipped"> {
  if (process.env.AGENT_SDLC_DATA_DIR?.trim() || process.env.VITEST === "true") {
    return Promise.resolve("skipped");
  }
  if (!pending) pending = migrateFlatDataIntoEnv();
  return pending;
}

export async function migrateFlatDataIntoEnv(input?: {
  legacyDir: string;
  targetDir: string;
}): Promise<"moved" | "skipped"> {
  if (!input && process.env.AGENT_SDLC_DATA_DIR?.trim()) return "skipped";
  const legacyDir = input?.legacyDir ?? path.join(process.cwd(), ".data");
  const targetDir = input?.targetDir ?? dataRoot();
  if (path.resolve(legacyDir) === path.resolve(targetDir)) return "skipped";
  if (await exists(path.join(targetDir, "active.json"))) return "skipped";
  if (await exists(path.join(targetDir, "workspaces"))) return "skipped";

  const present: string[] = [];
  for (const name of MOVABLE) {
    if (await exists(path.join(legacyDir, name))) present.push(name);
  }
  if (present.length === 0) return "skipped";

  await mkdir(targetDir, { recursive: true });
  for (const name of present) {
    await rename(path.join(legacyDir, name), path.join(targetDir, name));
  }
  log.info("boot", "Moved shared data into this environment", {
    env: runtimeEnv(),
    dir: targetDir,
    files: present,
  });
  return "moved";
}
