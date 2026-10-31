/** Persist which PR review comment ids we already forwarded to the worker. */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { getActive, workspaceReviewSeenPath } from "./workspace.ts";

async function seenFile(): Promise<string> {
  const { workspaceId } = await getActive();
  return workspaceReviewSeenPath(workspaceId);
}

async function load(): Promise<string[]> {
  try {
    const raw = await readFile(await seenFile(), "utf8");
    const data = JSON.parse(raw) as { ids?: string[] };
    return data.ids ?? [];
  } catch {
    return [];
  }
}

async function save(ids: string[]) {
  const file = await seenFile();
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify({ ids }, null, 2));
}

export async function listSeenReviewCommentIds(): Promise<Set<string>> {
  return new Set(await load());
}

export async function markReviewCommentsSeen(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const current = await load();
  const next = new Set(current);
  for (const id of ids) next.add(id);
  await save([...next]);
}
