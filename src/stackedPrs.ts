/**
 * Stacked-PR manifests — manager-owned multi-layer delivery state.
 * One parent ticket → ordered atomic layers; coder implements one layer at a time.
 */
import { readdir } from "node:fs/promises";
import path from "node:path";
import { getActive, workspaceDir } from "./workspace.ts";
import { isENOENT } from "./fsErrors.ts";
import { readJsonFileOrNull, writeJsonAtomic } from "./jsonFile.ts";
import { log } from "./log.ts";

export type StackedPrLayerStatus =
  | "planned"
  | "coding"
  | "pr_opened"
  | "ci_green"
  | "needs_review"
  | "merged"
  | "blocked";

export type StackedPrLayer = {
  /** 1-based index in the stack. */
  index: number;
  title: string;
  scope: string;
  acceptance: string;
  status: StackedPrLayerStatus;
  /** Optional dependency note (usually previous layer). */
  dependsOn?: string;
  branch?: string;
  prUrl?: string;
  agentId?: string;
  agentUrl?: string;
  updatedAt: string;
};

export type StackedPrManifest = {
  /** Parent tracker ticket (e.g. GH-42). */
  ticketId: string;
  createdAt: string;
  updatedAt: string;
  /** Original ticket brief. */
  sourceText: string;
  repoUrl: string;
  reason: string;
  layers: StackedPrLayer[];
  /** GitHub native stack number once registered (2+ PRs). */
  githubStackedPrNumber?: number;
};

function stackedPrsDir(workspaceId: string) {
  return path.join(workspaceDir(workspaceId), "stacked-prs");
}

function stackPath(workspaceId: string, ticketId: string) {
  const safe = ticketId.replace(/[^A-Za-z0-9._-]+/g, "_");
  return path.join(stackedPrsDir(workspaceId), `${safe}.json`);
}

function parseStackedPrManifest(
  parsed: unknown,
  file: string,
): StackedPrManifest {
  const stack = parsed as StackedPrManifest;
  if (!stack?.ticketId || !Array.isArray(stack.layers)) {
    log.error("stackedPrs", "Invalid stacked-PR manifest", { file });
    throw new Error(`Corrupt stacked-PR manifest: ${file}`);
  }
  return stack;
}

export async function saveStackedPrManifest(stack: StackedPrManifest): Promise<void> {
  const { workspaceId } = await getActive();
  const file = stackPath(workspaceId, stack.ticketId);
  const next: StackedPrManifest = {
    ...stack,
    updatedAt: new Date().toISOString(),
  };
  await writeJsonAtomic(file, next);
}

export async function loadStackedPrManifest(ticketId: string): Promise<StackedPrManifest | null> {
  const { workspaceId } = await getActive();
  const file = stackPath(workspaceId, ticketId);
  const parsed = await readJsonFileOrNull<unknown>(file);
  if (parsed === null) return null;
  return parseStackedPrManifest(parsed, file);
}

export async function listStackedPrManifests(): Promise<StackedPrManifest[]> {
  const { workspaceId } = await getActive();
  const dir = stackedPrsDir(workspaceId);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (err) {
    if (isENOENT(err)) return [];
    throw err;
  }
  const out: StackedPrManifest[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const file = path.join(dir, name);
    const parsed = await readJsonFileOrNull<unknown>(file);
    if (parsed === null) continue;
    out.push(parseStackedPrManifest(parsed, file));
  }
  return out;
}

export function activeLayer(stack: StackedPrManifest): StackedPrLayer | undefined {
  return (
    stack.layers.find((l) =>
      ["coding", "pr_opened", "ci_green", "needs_review"].includes(l.status),
    ) ?? stack.layers.find((l) => l.status === "planned")
  );
}

export function layerByIndex(
  stack: StackedPrManifest,
  index: number,
): StackedPrLayer | undefined {
  return stack.layers.find((l) => l.index === index);
}

export function nextPlannedStackedPrLayer(
  stack: StackedPrManifest,
): StackedPrLayer | undefined {
  return stack.layers.find((l) => l.status === "planned");
}

export async function patchStackedPrLayer(
  ticketId: string,
  index: number,
  patch: Partial<Omit<StackedPrLayer, "index">>,
): Promise<StackedPrManifest | null> {
  const stack = await loadStackedPrManifest(ticketId);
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
  await saveStackedPrManifest(next);
  return next;
}

export async function markStackedPrLayerPrOpened(input: {
  ticketId: string;
  layerIndex: number;
  prUrl: string;
  branch?: string;
  agentId?: string;
  agentUrl?: string;
}): Promise<StackedPrManifest | null> {
  return patchStackedPrLayer(input.ticketId, input.layerIndex, {
    status: "pr_opened",
    prUrl: input.prUrl,
    ...(input.branch ? { branch: input.branch } : {}),
    ...(input.agentId ? { agentId: input.agentId } : {}),
    ...(input.agentUrl ? { agentUrl: input.agentUrl } : {}),
  });
}

export async function markStackedPrLayerCiGreen(input: {
  ticketId: string;
  layerIndex: number;
  prUrl: string;
  branch?: string;
  agentId?: string;
  agentUrl?: string;
}): Promise<StackedPrManifest | null> {
  return patchStackedPrLayer(input.ticketId, input.layerIndex, {
    status: "ci_green",
    prUrl: input.prUrl,
    ...(input.branch ? { branch: input.branch } : {}),
    ...(input.agentId ? { agentId: input.agentId } : {}),
    ...(input.agentUrl ? { agentUrl: input.agentUrl } : {}),
  });
}

export async function markStackedPrLayerMerged(input: {
  ticketId: string;
  layerIndex: number;
}): Promise<StackedPrManifest | null> {
  return patchStackedPrLayer(input.ticketId, input.layerIndex, {
    status: "merged",
  });
}

/** Label for UI / brief: "GH-42 · layer 2/4". */
export function stackedPrPositionLabel(stack: StackedPrManifest, index: number): string {
  return `${stack.ticketId} · layer ${index}/${stack.layers.length}`;
}

/** Canonical short branch for GitHub native stacks: stack/GH-47/s01-schema. */
export function canonicalStackedPrBranch(input: {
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
 * Manager will normalize to canonicalStackedPrBranch after the PR opens.
 * Still ask the agent for a short name so diffs stay readable.
 */
export function stackedPrBranchSuffixGuidance(index: number): string {
  const nn = String(index).padStart(2, "0");
  return [
    `Branch naming (GitHub stacked PRs): prefer a short name like stack/<ticket>/s${nn}-<slug>.`,
    `The manager will rewrite to the canonical stack/…/s${nn}-… branch if the Cloud Agent invents a long cursor/… name.`,
  ].join(" ");
}

/** Find which stack/layer owns a PR URL (for review routing). */
export async function findStackedPrLayerByPrUrl(
  prUrl: string,
): Promise<{ stack: StackedPrManifest; layer: StackedPrLayer } | null> {
  const stacks = await listStackedPrManifests();
  for (const stack of stacks) {
    const layer = stack.layers.find((l) => l.prUrl === prUrl);
    if (layer) return { stack, layer };
  }
  return null;
}

export async function patchStackedPrManifest(
  ticketId: string,
  patch: Partial<
    Pick<StackedPrManifest, "githubStackedPrNumber" | "reason" | "sourceText">
  >,
): Promise<StackedPrManifest | null> {
  const stack = await loadStackedPrManifest(ticketId);
  if (!stack) return null;
  const next = { ...stack, ...patch, updatedAt: new Date().toISOString() };
  await saveStackedPrManifest(next);
  return next;
}
