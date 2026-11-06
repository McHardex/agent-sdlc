/** Persist which PR review comment ids we already forwarded to the worker. */
import { getActive, workspaceReviewSeenPath } from "./workspace.ts";
import { readJsonEnvelopeOrEmpty, writeJsonAtomic } from "./jsonFile.ts";

async function seenFile(): Promise<string> {
  const { workspaceId } = await getActive();
  return workspaceReviewSeenPath(workspaceId);
}

async function load(): Promise<string[]> {
  const file = await seenFile();
  return readJsonEnvelopeOrEmpty<string>(file, "ids", {
    logTag: "reviewSeen",
    corruptError: "Corrupt review-seen log",
  });
}

async function save(ids: string[]) {
  await writeJsonAtomic(await seenFile(), { ids });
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
