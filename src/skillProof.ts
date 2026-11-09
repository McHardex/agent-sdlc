/**
 * Rows saved when a measured skill runs.
 * One row is one ticket, the skill text that was loaded, and whether that point happened.
 * The skill file changes only when you put an older text back.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { readJsonFileOrNull, writeJsonAtomic } from "./jsonFile.ts";
import { log } from "./log.ts";
import {
  clearSkillPlaybookCache,
  skillMarkdownPath,
  skillPlaybookOrEmpty,
  splitSkillFile,
} from "./skillPlaybooks.ts";
import { getActive, workspaceDir } from "./workspace.ts";

export type SkillProofRow = {
  ticket: string;
  /** Which skill text was loaded, named by the day it was first seen. */
  text: string;
  missed: boolean;
  note: string;
};

export type SkillProofSide = {
  label: string;
  rows: SkillProofRow[];
};

export type SkillProofPoint = {
  skill: string;
  pointId: string;
  point: string;
  canRevert: boolean;
  previous: SkillProofSide;
  current: SkillProofSide;
};

type StoredText = {
  skill: string;
  hash: string;
  label: string;
  body: string;
  since: string;
};

type StoredRow = {
  ticket: string;
  skill: string;
  point: string;
  textHash: string;
  missed: boolean;
  note: string;
  at: string;
};

type SkillProofFile = {
  texts: StoredText[];
  rows: StoredRow[];
};

const MEASURED = [
  {
    skill: "wayfinder",
    pointId: "map-before-coding",
    point: "Coding started before the map was settled",
  },
  {
    skill: "matt-pocock-code-review",
    pointId: "second-agent",
    point: "A second agent started on a ticket that already had one",
  },
] as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function missedCount(rows: SkillProofRow[]): number {
  return rows.filter((row) => row.missed).length;
}

export function skillTextHash(body: string): string {
  return createHash("sha256").update(body).digest("hex").slice(0, 12);
}

export function skillTextLabel(iso: string): string {
  const date = new Date(iso);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

/** Null when this wayfinder call did not really run (the vitest shortcut). */
export function wayfinderPointResult(
  summary: string,
  mapClear: boolean,
): { missed: boolean; note: string } | null {
  if (summary.startsWith("vitest-skip")) return null;
  if (summary.startsWith("wayfinder-fail-open")) {
    return { missed: true, note: "Coding started. The map was not settled." };
  }
  if (mapClear) return { missed: false, note: "The map was settled before coding." };
  return { missed: false, note: "Coding waited until the map was settled." };
}

export function codeReviewNote(starts: number): { missed: boolean; note: string } {
  if (starts >= 2) return { missed: true, note: "A second agent started." };
  if (starts === 1) return { missed: false, note: "One agent. No second start." };
  return { missed: false, note: "The skill text was loaded. No second agent yet." };
}

function measuredPoint(skill: string, pointId: string) {
  return MEASURED.find((point) => point.skill === skill && point.pointId === pointId);
}

async function proofFile(): Promise<string> {
  const { workspaceId } = await getActive();
  return path.join(workspaceDir(workspaceId), "skill-proof.json");
}

async function readStore(): Promise<SkillProofFile> {
  const data = await readJsonFileOrNull<Partial<SkillProofFile>>(await proofFile());
  return {
    texts: Array.isArray(data?.texts) ? data.texts : [],
    rows: Array.isArray(data?.rows) ? data.rows : [],
  };
}

async function writeStore(data: SkillProofFile): Promise<void> {
  await writeJsonAtomic(await proofFile(), data);
}

export async function applySkillPoint(input: {
  skill: string;
  pointId: string;
  ticket: string;
  missed: boolean;
  note: string;
  body: string;
  onlyIfRowExists?: boolean;
  now?: string;
}): Promise<void> {
  const point = measuredPoint(input.skill, input.pointId);
  if (!point) throw new Error(`unknown skill point: ${input.skill}/${input.pointId}`);
  const data = await readStore();
  const now = input.now ?? new Date().toISOString();
  if (input.onlyIfRowExists) {
    let changed = false;
    for (const row of data.rows) {
      if (row.ticket !== input.ticket || row.skill !== point.skill || row.point !== point.point) continue;
      if (input.missed && !row.missed) {
        row.missed = true;
        row.note = input.note;
        row.at = now;
        changed = true;
      } else if (!row.missed && row.note !== input.note) {
        row.note = input.note;
        changed = true;
      }
    }
    if (changed) await writeStore(data);
    return;
  }
  const body = input.body.trim();
  if (!body) return;
  const hash = skillTextHash(body);
  if (!data.texts.some((text) => text.skill === input.skill && text.hash === hash)) {
    data.texts.push({
      skill: input.skill,
      hash,
      label: skillTextLabel(now),
      body,
      since: now,
    });
  }
  const existing = data.rows.find(
    (row) =>
      row.ticket === input.ticket &&
      row.skill === point.skill &&
      row.point === point.point &&
      row.textHash === hash,
  );
  if (!existing) {
    data.rows.push({
      ticket: input.ticket,
      skill: point.skill,
      point: point.point,
      textHash: hash,
      missed: input.missed,
      note: input.note,
      at: now,
    });
  } else if (input.missed && !existing.missed) {
    existing.missed = true;
    existing.note = input.note;
    existing.at = now;
  } else if (!existing.missed && existing.note !== input.note) {
    existing.note = input.note;
  }
  await writeStore(data);
}

/** Save a row for the skill text on disk. A failure here does not stop the ticket. */
export async function recordSkillPoint(input: {
  skill: string;
  pointId: string;
  ticket: string;
  missed: boolean;
  note: string;
}): Promise<void> {
  try {
    await applySkillPoint({ ...input, body: skillPlaybookOrEmpty(input.skill) });
  } catch (error) {
    log.error("skill-proof", "Could not save the skill row", {
      skill: input.skill,
      ticket: input.ticket,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function recordCodeReviewRun(ticket: string, starts: number): Promise<void> {
  const judged = codeReviewNote(starts);
  await recordSkillPoint({
    skill: "matt-pocock-code-review",
    pointId: "second-agent",
    ticket,
    missed: judged.missed,
    note: judged.note,
  });
}

/** Mark the code-review row when another agent starts. Does nothing if that skill was not loaded. */
export async function noteCodeReviewAgents(ticket: string, starts: number): Promise<void> {
  const judged = codeReviewNote(starts);
  try {
    await applySkillPoint({
      skill: "matt-pocock-code-review",
      pointId: "second-agent",
      ticket,
      missed: judged.missed,
      note: judged.note,
      body: "",
      onlyIfRowExists: true,
    });
  } catch (error) {
    log.error("skill-proof", "Could not update the code-review row", {
      ticket,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function textsFor(data: SkillProofFile, skill: string): StoredText[] {
  return data.texts
    .filter((text) => text.skill === skill)
    .sort((a, b) => a.since.localeCompare(b.since) || a.hash.localeCompare(b.hash));
}

function sideRows(rows: StoredRow[], texts: StoredText[], hash: string | undefined): SkillProofRow[] {
  if (!hash) return [];
  const label = texts.find((text) => text.hash === hash)?.label ?? "";
  return rows
    .filter((row) => row.textHash === hash)
    .map((row) => ({
      ticket: row.ticket,
      text: label,
      missed: row.missed,
      note: row.note,
    }));
}

/** Current text is the file on disk. The other column is the version next to it. */
export function buildSkillProofPoints(
  data: SkillProofFile,
  currentHash: Record<string, string>,
): SkillProofPoint[] {
  const points: SkillProofPoint[] = [];
  for (const point of MEASURED) {
    const texts = textsFor(data, point.skill);
    const rows = data.rows.filter((row) => row.skill === point.skill && row.point === point.point);
    if (rows.length === 0) continue;
    const fileHash = currentHash[point.skill];
    const onFile = Boolean(fileHash && texts.some((text) => text.hash === fileHash));
    const latest = texts.at(-1);
    const current = onFile ? fileHash : latest?.hash;
    const resolvedIndex = onFile ? texts.findIndex((text) => text.hash === fileHash) : texts.length - 1;
    const comparison =
      resolvedIndex >= 0 && resolvedIndex < texts.length - 1
        ? latest?.hash
        : resolvedIndex > 0
          ? texts[resolvedIndex - 1]?.hash
          : undefined;
    const comparisonText = texts.find((text) => text.hash === comparison);
    const currentText = texts.find((text) => text.hash === current);
    const canRevert = Boolean(
      onFile &&
        comparisonText &&
        currentText &&
        comparisonText.since < currentText.since,
    );
    points.push({
      skill: point.skill,
      pointId: point.pointId,
      point: point.point,
      canRevert,
      previous: {
        label: "Previous text",
        rows: sideRows(rows, texts, comparison === current ? undefined : comparison),
      },
      current: { label: "Current text", rows: sideRows(rows, texts, current) },
    });
  }
  return points;
}

export async function skillProofView(): Promise<SkillProofPoint[]> {
  const data = await readStore();
  const currentHash: Record<string, string> = {};
  for (const point of MEASURED) {
    if (currentHash[point.skill]) continue;
    const body = skillPlaybookOrEmpty(point.skill);
    if (body) currentHash[point.skill] = skillTextHash(body);
  }
  return buildSkillProofPoints(data, currentHash);
}

export function skillMissDrafts(
  points: SkillProofPoint[],
  proposals: { id: string }[],
): { id: string; title: string; evidence: string }[] {
  const drafts: { id: string; title: string; evidence: string }[] = [];
  for (const point of points) {
    const id = `skill:${point.skill}:${point.pointId}`;
    if (proposals.some((proposal) => proposal.id === id)) continue;
    const missed = point.current.rows.filter((row) => row.missed);
    if (missed.length < 2) continue;
    const names = missed
      .slice(0, 5)
      .map((row) => row.ticket)
      .join(", ");
    drafts.push({
      id,
      title: point.point,
      evidence: `On the current text of ${point.skill}, this happened on ${missed.length} of ${point.current.rows.length} tickets: ${names}. This card only suggests a change. The skill text stays until you change it.`,
    });
  }
  return drafts;
}

export async function revertSkillText(
  skill: string,
  skillsRoot?: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!MEASURED.some((point) => point.skill === skill)) {
    return { ok: false, reason: "That skill is not measured yet." };
  }
  const data = await readStore();
  const texts = textsFor(data, skill);
  const file = skillMarkdownPath(skill, skillsRoot);
  const raw = await readFile(file, "utf8");
  const split = splitSkillFile(raw);
  const currentHash = skillTextHash(split.body);
  const index = texts.findIndex((text) => text.hash === currentHash);
  if (index < 0) {
    return { ok: false, reason: "The skill file changed and has not been recorded yet." };
  }
  if (index !== texts.length - 1) {
    return { ok: false, reason: "The file is already an older text." };
  }
  if (index === 0) return { ok: false, reason: "There is no older text to put back." };
  const older = texts[index - 1];
  if (!older) return { ok: false, reason: "There is no older text to put back." };
  const front = split.front;
  const next = front ? (front.endsWith("\n") ? front : `${front}\n`) + `${older.body.trim()}\n` : `${older.body.trim()}\n`;
  await writeFile(file, next);
  clearSkillPlaybookCache(skill);
  return { ok: true };
}
