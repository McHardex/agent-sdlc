/**
 * Deferred notify items Jev classified as `digest`.
 * Morning briefing drains pending digests for the active workspace.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { getActive, workspaceDir } from "./workspace.ts";

export type DigestItem = {
  id: string;
  title: string;
  body: string;
  outcome: string;
  /** Why Jev held this for digest (attention router). */
  reason?: string;
  /** Jev priority when known — surfaces in morning briefing. */
  priority?: "P0" | "P1" | "P2";
  createdAt: string;
  deliveredAt?: string;
};

function digestPath(workspaceId: string) {
  return path.join(workspaceDir(workspaceId), "digest.json");
}

async function load(workspaceId: string): Promise<DigestItem[]> {
  try {
    const raw = await readFile(digestPath(workspaceId), "utf8");
    const data = JSON.parse(raw) as { items?: DigestItem[] };
    return data.items ?? [];
  } catch {
    return [];
  }
}

async function save(workspaceId: string, items: DigestItem[]) {
  const file = digestPath(workspaceId);
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify({ items }, null, 2));
  await rename(tmp, file);
}

export async function enqueueDigest(input: {
  title: string;
  body: string;
  outcome: string;
  reason?: string;
  priority?: "P0" | "P1" | "P2";
}): Promise<DigestItem> {
  const { workspaceId } = await getActive();
  const items = await load(workspaceId);
  const item: DigestItem = {
    id: randomBytes(4).toString("hex"),
    title: input.title,
    body: input.body,
    outcome: input.outcome,
    ...(input.reason ? { reason: input.reason } : {}),
    ...(input.priority ? { priority: input.priority } : {}),
    createdAt: new Date().toISOString(),
  };
  items.push(item);
  await save(workspaceId, items);
  return item;
}

export async function listPendingDigests(): Promise<DigestItem[]> {
  const { workspaceId } = await getActive();
  return (await load(workspaceId)).filter((item) => !item.deliveredAt);
}

export async function markDigestsDelivered(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const { workspaceId } = await getActive();
  const want = new Set(ids);
  const now = new Date().toISOString();
  const items = await load(workspaceId);
  let changed = false;
  for (const item of items) {
    if (want.has(item.id) && !item.deliveredAt) {
      item.deliveredAt = now;
      changed = true;
    }
  }
  if (changed) await save(workspaceId, items);
}
