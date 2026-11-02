/**
 * Stacked-PR manifests — manager-owned multi-layer delivery state.
 * One parent ticket → ordered atomic layers; coder implements one layer at a time.
 */
import { mkdir, readFile, rename, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { getActive, workspaceDir } from "./workspace.ts";

export type StackLayerStatus =
  | "planned"
  | "coding"
  | "pr_opened"
  | "ci_green"
  | "needs_review"
  | "merged"
  | "blocked";

export type StackLayer = {
  /** 1-based index in the stack. */
  index: number;
  title: string;
  scope: string;
  acceptance: string;
  status: StackLayerStatus;
  /** Optional dependency note (usually previous layer). */
  dependsOn?: string;
  branch?: string;
  prUrl?: string;
  agentId?: string;
  agentUrl?: string;
  updatedAt: string;
};

export type StackManifest = {
  /** Parent tracker ticket (e.g. GH-42). */
  ticketId: string;
  createdAt: string;
  updatedAt: string;
  /** Original ticket brief. */
  sourceText: string;
  repoUrl: string;
  reason: string;
  layers: StackLayer[];
  /** GitHub native stack number once registered (2+ PRs). */
  githubStackNumber?: number;
};

function stacksDir(workspaceId: string) {
  return path.join(workspaceDir(workspaceId), "stacks");
}

function stackPath(workspaceId: string, ticketId: string) {
  const safe = ticketId.replace(/[^A-Za-z0-9._-]+/g, "_");
  return path.join(stacksDir(workspaceId), `${safe}.json`);
}

export async function saveStack(stack: StackManifest): Promise<void> {
  const { workspaceId } = await getActive();
  const dir = stacksDir(workspaceId);
  await mkdir(dir, { recursive: true });
  const file = stackPath(workspaceId, stack.ticketId);
  const tmp = `${file}.${process.pid}.tmp`;
  const next: StackManifest = {
    ...stack,
    updatedAt: new Date().toISOString(),
  };
  await writeFile(tmp, JSON.stringify(next, null, 2));
  await rename(tmp, file);
}

export async function loadStack(ticketId: string): Promise<StackManifest | null> {
  const { workspaceId } = await getActive();
  try {
    const raw = await readFile(stackPath(workspaceId, ticketId), "utf8");
    const parsed = JSON.parse(raw) as StackManifest;
    if (!parsed?.ticketId || !Array.isArray(parsed.layers)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function listStacks(): Promise<StackManifest[]> {
  const { workspaceId } = await getActive();
  const dir = stacksDir(workspaceId);
  try {
    const names = await readdir(dir);
    const out: StackManifest[] = [];
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      try {
        const raw = await readFile(path.join(dir, name), "utf8");
        const parsed = JSON.parse(raw) as StackManifest;
        if (parsed?.ticketId && Array.isArray(parsed.layers)) out.push(parsed);
      } catch {
        // skip corrupt
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function activeLayer(stack: StackManifest): StackLayer | undefined {
  return (
    stack.layers.find((l) =>
      ["coding", "pr_opened", "ci_green", "needs_review"].includes(l.status),
    ) ?? stack.layers.find((l) => l.status === "planned")
  );
}

export function layerByIndex(
  stack: StackManifest,
  index: number,
): StackLayer | undefined {
  return stack.layers.find((l) => l.index === index);
}

export function nextPlannedLayer(
  stack: StackManifest,
): StackLayer | undefined {
  return stack.layers.find((l) => l.status === "planned");
}

export async function patchStackLayer(
  ticketId: string,
  index: number,
  patch: Partial<Omit<StackLayer, "index">>,
): Promise<StackManifest | null> {
  const stack = await loadStack(ticketId);
  if (!stack) return null;
  const layers = stack.layers.map((layer) => {
    if (layer.index !== index) return layer;
    return {
      ...layer,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
  });
  const next = { ...stack, layers };
  await saveStack(next);
  return next;
}

export async function markStackLayerPrOpened(input: {
  ticketId: string;
  layerIndex: number;
  prUrl: string;
  branch?: string;
  agentId?: string;
  agentUrl?: string;
}): Promise<StackManifest | null> {
  return patchStackLayer(input.ticketId, input.layerIndex, {
    status: "pr_opened",
    prUrl: input.prUrl,
    ...(input.branch ? { branch: input.branch } : {}),
    ...(input.agentId ? { agentId: input.agentId } : {}),
    ...(input.agentUrl ? { agentUrl: input.agentUrl } : {}),
  });
}

export async function markStackLayerCiGreen(input: {
  ticketId: string;
  layerIndex: number;
  prUrl: string;
  branch?: string;
  agentId?: string;
  agentUrl?: string;
}): Promise<StackManifest | null> {
  return patchStackLayer(input.ticketId, input.layerIndex, {
    status: "ci_green",
    prUrl: input.prUrl,
    ...(input.branch ? { branch: input.branch } : {}),
    ...(input.agentId ? { agentId: input.agentId } : {}),
    ...(input.agentUrl ? { agentUrl: input.agentUrl } : {}),
  });
}

export async function markStackLayerMerged(input: {
  ticketId: string;
  layerIndex: number;
}): Promise<StackManifest | null> {
  return patchStackLayer(input.ticketId, input.layerIndex, {
    status: "merged",
  });
}

/** Label for UI / brief: "GH-42 · layer 2/4". */
export function stackPositionLabel(stack: StackManifest, index: number): string {
  return `${stack.ticketId} · layer ${index}/${stack.layers.length}`;
}

/** Canonical short branch for GitHub native stacks: stack/GH-47/s01-schema. */
export function canonicalStackBranch(input: {
  ticketId: string;
  layerIndex: number;
  title: string;
}): string {
  const nn = String(input.layerIndex).padStart(2, "0");
  const slug = input.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `stack/${input.ticketId}/s${nn}${slug ? `-${slug}` : ""}`;
}

/**
 * Manager will normalize to canonicalStackBranch after the PR opens.
 * Still ask the agent for a short name so diffs stay readable.
 */
export function stackBranchSuffixGuidance(index: number): string {
  const nn = String(index).padStart(2, "0");
  return [
    `Branch naming (GitHub stacked PRs): prefer a short name like stack/<ticket>/s${nn}-<slug>.`,
    `The manager will rewrite to the canonical stack/…/s${nn}-… branch if the Cloud Agent invents a long cursor/… name.`,
  ].join(" ");
}

/** Find which stack/layer owns a PR URL (for review routing). */
export async function findStackLayerByPrUrl(
  prUrl: string,
): Promise<{ stack: StackManifest; layer: StackLayer } | null> {
  const stacks = await listStacks();
  for (const stack of stacks) {
    const layer = stack.layers.find((l) => l.prUrl === prUrl);
    if (layer) return { stack, layer };
  }
  return null;
}

export async function patchStackManifest(
  ticketId: string,
  patch: Partial<
    Pick<StackManifest, "githubStackNumber" | "reason" | "sourceText">
  >,
): Promise<StackManifest | null> {
  const stack = await loadStack(ticketId);
  if (!stack) return null;
  const next = { ...stack, ...patch, updatedAt: new Date().toISOString() };
  await saveStack(next);
  return next;
}
