/**
 * Last morning-briefing snapshot — so Telegram can answer / act on brief items.
 */
import path from "node:path";
import { log } from "./log.ts";
import { readJsonFileOrNull, writeJsonAtomic } from "./jsonFile.ts";
import { resolveCloudAgentUrl } from "./cloudAgentUrl.ts";
import type { Priority } from "./ports.ts";
import { getActive, workspaceDir } from "./workspace.ts";

export type BriefSection = "do_now" | "review" | "later";

export type LastBriefItem = {
  ticketId: string;
  status: string;
  section: BriefSection;
  /** 1-based rank within the section (matches digest numbering). */
  rank?: number;
  summary?: string;
  blurb?: string;
  priority?: Priority;
  prUrl?: string;
  issueUrl?: string;
  repoUrl?: string;
  branch?: string;
  agentId?: string;
  /** Cursor Cloud Agent UI — primary reference to the coding run. */
  agentUrl?: string;
};

export type LastBrief = {
  sentAt: string;
  items: LastBriefItem[];
};

function briefPath(workspaceId: string) {
  return path.join(workspaceDir(workspaceId), "lastBrief.json");
}

function parseLastBrief(raw: LastBrief, file: string): LastBrief {
  if (!raw?.sentAt || !Array.isArray(raw.items)) {
    log.error("lastBrief", "Invalid lastBrief.json shape", { file });
    throw new Error(`Invalid lastBrief.json: ${file}`);
  }
  return {
    ...raw,
    items: raw.items.map((item) => {
      const agentUrl = resolveCloudAgentUrl(item);
      return agentUrl ? { ...item, agentUrl } : item;
    }),
  };
}

export async function saveLastBrief(brief: LastBrief): Promise<void> {
  const { workspaceId } = await getActive();
  await writeJsonAtomic(briefPath(workspaceId), brief);
}

export async function loadLastBrief(): Promise<LastBrief | null> {
  const { workspaceId } = await getActive();
  const file = briefPath(workspaceId);
  const parsed = await readJsonFileOrNull<LastBrief>(file);
  if (parsed === null) return null;
  return parseLastBrief(parsed, file);
}

/**
 * Bind human text to a brief item: GH-N / ticket id, PR number, or "#3" / "number 3"
 * within a section when only one section has that rank (or prefer review, then do_now).
 */
export function resolveBriefItem(
  text: string,
  items: LastBriefItem[],
): LastBriefItem | undefined {
  if (items.length === 0) return undefined;
  const lower = text.toLowerCase();

  const byTicket = items.find((item) =>
    lower.includes(item.ticketId.toLowerCase()),
  );
  if (byTicket) return byTicket;

  const prMatch = lower.match(/\b(?:pr|pull request)\s*#?\s*(\d+)\b/);
  if (prMatch) {
    const n = prMatch[1]!;
    const hit = items.find((item) => item.prUrl?.includes(`/pull/${n}`));
    if (hit) return hit;
  }

  // `#1` has no word-boundary before `#` (both non-word) — allow whitespace/start.
  const ordinal = lower.match(
    /(?:^|[\s,;:(])(?:#|number|item|no\.?)\s*(\d+)\b|\b(?:the\s+)?(?:top|first)\b/,
  );
  if (ordinal) {
    const rank =
      ordinal[1] != null
        ? Number(ordinal[1])
        : /top|first/.test(ordinal[0]!)
          ? 1
          : NaN;
    if (Number.isFinite(rank)) {
      const inReview = items.find(
        (i) => i.section === "review" && i.rank === rank,
      );
      if (inReview) return inReview;
      const inDoNow = items.find(
        (i) => i.section === "do_now" && i.rank === rank,
      );
      if (inDoNow) return inDoNow;
      const inLater = items.find(
        (i) => i.section === "later" && i.rank === rank,
      );
      if (inLater) return inLater;
    }
  }

  if (items.length === 1) return items[0];
  return undefined;
}
