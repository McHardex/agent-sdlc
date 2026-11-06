/**
 * Short conversational focus for brief follow-up ("What brand?" after PR 24).
 */
import path from "node:path";
import { readJsonFileOrNull, writeJsonAtomic } from "./jsonFile.ts";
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

const emptyThread = (): BriefThread => ({
  turns: [],
  updatedAt: new Date().toISOString(),
});

function normalizeThread(parsed: BriefThread): BriefThread {
  return {
    ...(parsed.focusTicketId ? { focusTicketId: parsed.focusTicketId } : {}),
    turns: Array.isArray(parsed.turns) ? parsed.turns.slice(-12) : [],
    updatedAt: parsed.updatedAt ?? new Date().toISOString(),
  };
}

export async function loadBriefThread(): Promise<BriefThread> {
  const { workspaceId } = await getActive();
  const parsed = await readJsonFileOrNull<BriefThread>(threadPath(workspaceId));
  if (parsed === null) return emptyThread();
  return normalizeThread(parsed);
}

export async function saveBriefThread(thread: BriefThread): Promise<void> {
  const { workspaceId } = await getActive();
  const next: BriefThread = {
    ...(thread.focusTicketId ? { focusTicketId: thread.focusTicketId } : {}),
    turns: thread.turns.slice(-12),
    updatedAt: new Date().toISOString(),
  };
  await writeJsonAtomic(threadPath(workspaceId), next);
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
