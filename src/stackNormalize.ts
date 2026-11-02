/**
 * After a stacked layer PR opens: short branch, correct base, GitHub stack register.
 */
import { resolveGithubToken } from "./githubAuth.ts";
import { parsePullRequestUrl } from "./githubCi.ts";
import { parseOwnerRepo } from "./githubTracker.ts";
import { ensureGithubStackForLayers } from "./githubStacks.ts";
import { log } from "./log.ts";
import {
  canonicalStackBranch,
  loadStack,
  markStackLayerPrOpened,
  patchStackManifest,
  type StackLayer,
  type StackManifest,
} from "./stack.ts";

const API_VERSION = "2022-11-28";

function ownerRepo(repoUrl: string) {
  const path = repoUrl
    .trim()
    .replace(/^https?:\/\/github\.com\//, "")
    .replace(/\.git$/, "")
    .replace(/\/$/, "");
  return parseOwnerRepo(path);
}

async function ghApi(input: {
  method: string;
  path: string;
  body?: unknown;
  apiVersion?: string;
  token: string;
}): Promise<{ ok: boolean; status: number; json: unknown; text: string }> {
  const res = await fetch(`https://api.github.com${input.path}`, {
    method: input.method,
    headers: {
      Authorization: `Bearer ${input.token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": input.apiVersion ?? API_VERSION,
      ...(input.body ? { "Content-Type": "application/json" } : {}),
    },
    ...(input.body ? { body: JSON.stringify(input.body) } : {}),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text.trim() ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json, text };
}

export type NormalizeStackLayerResult = {
  prUrl: string;
  branch: string;
  githubStackNumber?: number;
  rewritten: boolean;
};

/**
 * Ensure this layer's PR uses a short stack/… branch, correct base ref, and
 * (when ≥2 PRs) is registered on a GitHub native stack.
 */
export async function normalizeOpenedStackLayer(input: {
  ticketId: string;
  layerIndex: number;
  prUrl: string;
  branch: string;
  agentId?: string;
  agentUrl?: string;
}): Promise<NormalizeStackLayerResult> {
  const stack = await loadStack(input.ticketId);
  if (!stack) {
    throw new Error(`No stack manifest for ${input.ticketId}`);
  }
  const layer = stack.layers.find((l) => l.index === input.layerIndex);
  if (!layer) {
    throw new Error(`No layer ${input.layerIndex} on ${input.ticketId}`);
  }

  const wantBranch = canonicalStackBranch({
    ticketId: stack.ticketId,
    layerIndex: layer.index,
    title: layer.title,
  });

  // Hermetic / demo PRs — record the layer without calling GitHub.
  if (/github\.com\/example\//i.test(input.prUrl)) {
    const branch = input.branch || wantBranch;
    await markStackLayerPrOpened({
      ticketId: stack.ticketId,
      layerIndex: layer.index,
      prUrl: input.prUrl,
      branch,
      ...(input.agentId ? { agentId: input.agentId } : {}),
      ...(input.agentUrl ? { agentUrl: input.agentUrl } : {}),
    });
    return { prUrl: input.prUrl, branch, rewritten: false };
  }

  const token = resolveGithubToken();
  const parsed = parsePullRequestUrl(input.prUrl);
  if (!parsed) throw new Error(`Bad PR URL: ${input.prUrl}`);
  const { owner, repo } = ownerRepo(stack.repoUrl);
  const prev = previousOpenedLayer(stack, layer.index);
  const wantBase = prev?.branch ?? (await defaultBranch(owner, repo, token));

  let prUrl = input.prUrl;
  let branch = input.branch;
  let rewritten = false;

  const prInfo = await ghApi({
    method: "GET",
    path: `/repos/${owner}/${repo}/pulls/${parsed.number}`,
    token,
  });
  if (!prInfo.ok) {
    throw new Error(
      `Could not read PR #${parsed.number}: ${prInfo.text.slice(0, 200)}`,
    );
  }
  const pr = prInfo.json as {
    number: number;
    title?: string;
    body?: string | null;
    head?: { ref?: string; sha?: string };
    base?: { ref?: string };
  };
  const headSha = pr.head?.sha;
  const headRef = pr.head?.ref ?? input.branch;
  const baseRef = pr.base?.ref ?? "";

  if (!headSha) {
    throw new Error(`PR #${parsed.number} has no head SHA`);
  }

  // 1) Canonical short branch at the same SHA.
  if (headRef !== wantBranch) {
    await ensureBranchAtSha({
      owner,
      repo,
      branch: wantBranch,
      sha: headSha,
      token,
    });
    const created = await ghApi({
      method: "POST",
      path: `/repos/${owner}/${repo}/pulls`,
      token,
      body: {
        title: pr.title || `Feature ${stack.ticketId} · Layer ${layer.index}`,
        head: wantBranch,
        base: wantBase,
        body: [
          pr.body?.trim() || "",
          "",
          `_Normalized from \`${headRef}\` for GitHub stacked PRs._`,
        ]
          .filter(Boolean)
          .join("\n"),
      },
    });
    if (!created.ok) {
      throw new Error(
        `Could not open canonical stack PR (${created.status}): ${created.text.slice(0, 280)}`,
      );
    }
    const newPr = created.json as { html_url?: string; number?: number };
    if (!newPr.html_url) {
      throw new Error("Canonical stack PR created without html_url");
    }
    // Close the long-named agent PR so review focuses on the stack PR.
    await ghApi({
      method: "PATCH",
      path: `/repos/${owner}/${repo}/pulls/${parsed.number}`,
      token,
      body: {
        state: "closed",
        body: [
          pr.body?.trim() || "",
          "",
          `Superseded by ${newPr.html_url} (canonical GitHub stack branch \`${wantBranch}\`).`,
        ]
          .filter(Boolean)
          .join("\n"),
      },
    });
    prUrl = newPr.html_url;
    branch = wantBranch;
    rewritten = true;
    log.info("stack", "Rewrote layer PR onto canonical branch", {
      ticket: stack.ticketId,
      layer: layer.index,
      from: headRef,
      to: wantBranch,
      prUrl,
    });
  } else {
    branch = wantBranch;
    // 2) Retarget base if needed.
    if (baseRef !== wantBase) {
      const patched = await ghApi({
        method: "PATCH",
        path: `/repos/${owner}/${repo}/pulls/${parsed.number}`,
        token,
        body: { base: wantBase },
      });
      if (!patched.ok) {
        throw new Error(
          `Could not retarget PR base to ${wantBase}: ${patched.text.slice(0, 200)}`,
        );
      }
      log.info("stack", "Retargeted stack layer PR base", {
        ticket: stack.ticketId,
        layer: layer.index,
        from: baseRef,
        to: wantBase,
      });
    }
  }

  await markStackLayerPrOpened({
    ticketId: stack.ticketId,
    layerIndex: layer.index,
    prUrl,
    branch,
    ...(input.agentId ? { agentId: input.agentId } : {}),
    ...(input.agentUrl ? { agentUrl: input.agentUrl } : {}),
  });

  // 3) Register GitHub native stack once we have 2+ opened layer PRs.
  const fresh = await loadStack(stack.ticketId);
  if (!fresh) {
    return { prUrl, branch, rewritten };
  }
  const openedUrls = fresh.layers
    .filter((l) => l.prUrl && ["pr_opened", "ci_green", "needs_review", "merged"].includes(l.status))
    .sort((a, b) => a.index - b.index)
    .map((l) => l.prUrl!)
    .filter(Boolean);

  let githubStackNumber = fresh.githubStackNumber;
  if (openedUrls.length >= 2) {
    try {
      const registered = await ensureGithubStackForLayers({
        repoUrl: fresh.repoUrl,
        prUrls: openedUrls,
        ...(fresh.githubStackNumber
          ? { existingStackNumber: fresh.githubStackNumber }
          : {}),
        token,
      });
      if (registered) {
        githubStackNumber = registered.number;
        await patchStackManifest(fresh.ticketId, {
          githubStackNumber: registered.number,
        });
      }
    } catch (error) {
      const err = error instanceof Error ? error.message : String(error);
      log.error("stack", "GitHub stack register failed", {
        ticket: fresh.ticketId,
        err,
      });
      throw new Error(`GitHub stack register failed: ${err}`);
    }
  }

  return {
    prUrl,
    branch,
    rewritten,
    ...(githubStackNumber != null ? { githubStackNumber } : {}),
  };
}

function previousOpenedLayer(
  stack: StackManifest,
  layerIndex: number,
): StackLayer | undefined {
  return [...stack.layers]
    .filter((l) => l.index < layerIndex && l.branch && l.prUrl)
    .sort((a, b) => b.index - a.index)[0];
}

async function defaultBranch(
  owner: string,
  repo: string,
  token: string,
): Promise<string> {
  const res = await ghApi({
    method: "GET",
    path: `/repos/${owner}/${repo}`,
    token,
  });
  if (res.ok && res.json && typeof res.json === "object") {
    const def = (res.json as { default_branch?: string }).default_branch;
    if (def) return def;
  }
  return "main";
}

async function ensureBranchAtSha(input: {
  owner: string;
  repo: string;
  branch: string;
  sha: string;
  token: string;
}): Promise<void> {
  const ref = `refs/heads/${input.branch}`;
  const existing = await ghApi({
    method: "GET",
    path: `/repos/${input.owner}/${input.repo}/git/ref/heads/${encodeURIComponent(input.branch)}`,
    token: input.token,
  });
  if (existing.ok) {
    const update = await ghApi({
      method: "PATCH",
      path: `/repos/${input.owner}/${input.repo}/git/refs/heads/${encodeURIComponent(input.branch)}`,
      token: input.token,
      body: { sha: input.sha, force: true },
    });
    if (!update.ok) {
      throw new Error(
        `Could not move ${input.branch} to ${input.sha}: ${update.text.slice(0, 200)}`,
      );
    }
    return;
  }
  const created = await ghApi({
    method: "POST",
    path: `/repos/${input.owner}/${input.repo}/git/refs`,
    token: input.token,
    body: { ref, sha: input.sha },
  });
  if (!created.ok) {
    throw new Error(
      `Could not create ${input.branch}: ${created.text.slice(0, 200)}`,
    );
  }
}
