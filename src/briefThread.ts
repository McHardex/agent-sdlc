/**
 * Short conversational focus for brief follow-up ("What brand?" after PR 24).
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { getActive, workspaceDir } from "./workspace.ts";

export type BriefThreadTurn = {
  role: "human" | "assistant";
  text: string;
  at: string;
};

export type BriefThread = {
  focusTicketId?: string;
  turns: BriefThreadTurn[];
  updatedAt: string;
};

function threadPath(workspaceId: string) {
  return path.join(workspaceDir(workspaceId), "briefThread.json");
}

export async function loadBriefThread(): Promise<BriefThread> {
  const { workspaceId } = await getActive();
  try {
    const raw = await readFile(threadPath(workspaceId), "utf8");
    const parsed = JSON.parse(raw) as BriefThread;
    return {
      ...(parsed.focusTicketId ? { focusTicketId: parsed.focusTicketId } : {}),
      turns: Array.isArray(parsed.turns) ? parsed.turns.slice(-12) : [],
      updatedAt: parsed.updatedAt ?? new Date().toISOString(),
    };
  } catch {
    return { turns: [], updatedAt: new Date().toISOString() };
  }
}

export async function saveBriefThread(thread: BriefThread): Promise<void> {
  const { workspaceId } = await getActive();
  const file = threadPath(workspaceId);
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  const next: BriefThread = {
    ...(thread.focusTicketId ? { focusTicketId: thread.focusTicketId } : {}),
    turns: thread.turns.slice(-12),
    updatedAt: new Date().toISOString(),
  };
  await writeFile(tmp, JSON.stringify(next, null, 2));
  await rename(tmp, file);
}

export async function appendBriefThread(input: {
  focusTicketId: string;
  human: string;
  assistant: string;
}): Promise<void> {
  const prior = await loadBriefThread();
  const at = new Date().toISOString();
  await saveBriefThread({
    focusTicketId: input.focusTicketId,
    turns: [
      ...prior.turns,
      { role: "human", text: input.human.slice(0, 800), at },
      { role: "assistant", text: input.assistant.slice(0, 2000), at },
    ],
    updatedAt: at,
  });
}
