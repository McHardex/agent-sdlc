/**
 * Load Matt Pocock (and other) skill playbooks from .agents/skills for Manager LLM / briefs.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { log } from "./log.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const skillsRoot = path.resolve(here, "..", ".agents", "skills");

type CachedSkill = { mtimeMs: number; body: string };
const cache = new Map<string, CachedSkill>();

export function skillsDirectory(): string {
  return skillsRoot;
}

/** Folder name only. A path in the id would write outside the skills directory. */
export function skillMarkdownPath(skillId: string, root = skillsRoot): string {
  if (!/^[a-z0-9-]+$/.test(skillId)) {
    throw new Error(`Skill id is not a folder name: ${skillId}`);
  }
  return path.join(root, skillId, "SKILL.md");
}

export function splitSkillFile(raw: string): { front: string; body: string } {
  const match = raw.match(/^---[\s\S]*?---\s*/);
  if (!match) return { front: "", body: raw.trim() };
  return { front: match[0], body: raw.slice(match[0].length).trim() };
}

export function clearSkillPlaybookCache(skillId?: string): void {
  if (skillId) cache.delete(skillId);
  else cache.clear();
}

/** Read SKILL.md body (no frontmatter) for a skill folder name. */
export function loadSkillPlaybook(skillId: string): string {
  const file = skillMarkdownPath(skillId);
  if (!fs.existsSync(file)) {
    throw new Error(`Skill playbook missing: ${skillId} (${file})`);
  }
  const mtimeMs = fs.statSync(file).mtimeMs;
  const hit = cache.get(skillId);
  if (hit && hit.mtimeMs === mtimeMs) return hit.body;
  const body = splitSkillFile(fs.readFileSync(file, "utf8")).body;
  cache.set(skillId, { mtimeMs, body });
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
