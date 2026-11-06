/**
 * Load Matt Pocock (and other) skill playbooks from .agents/skills for Manager LLM / briefs.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { log } from "./log.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const skillsRoot = path.resolve(here, "..", ".agents", "skills");

const cache = new Map<string, string>();

/** Read SKILL.md body (no frontmatter) for a skill folder name. */
export function loadSkillPlaybook(skillId: string): string {
  const hit = cache.get(skillId);
  if (hit) return hit;
  const file = path.join(skillsRoot, skillId, "SKILL.md");
  if (!fs.existsSync(file)) {
    throw new Error(`Skill playbook missing: ${skillId} (${file})`);
  }
  const raw = fs.readFileSync(file, "utf8");
  const body = raw.replace(/^---[\s\S]*?---\s*/, "").trim();
  cache.set(skillId, body);
  return body;
}

export function skillPlaybookOrEmpty(skillId: string): string {
  try {
    return loadSkillPlaybook(skillId);
  } catch (error) {
    log.warn("skillPlaybooks", "Skill playbook missing — continuing without it", {
      skillId,
      error: error instanceof Error ? error.message : String(error),
    });
    return "";
  }
}

/** Skills the factory tracks for periodic updates. */
export const FACTORY_SKILL_IDS = [
  "grill-me",
  "grilling",
  "wayfinder",
  "matt-pocock-code-review",
  "improve-codebase-architecture",
] as const;
