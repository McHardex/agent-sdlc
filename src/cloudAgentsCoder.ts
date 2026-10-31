/**
 * CoderPort backed by Cursor Cloud Agents API (v1).
 * Creates an agent with autoCreatePR, polls until a PR URL appears.
 */
import "dotenv/config";
import type { CoderPort } from "./ports.ts";
import {
  deriveAcceptanceCriteria,
  formatCriteriaFallbackSection,
} from "./acceptance.ts";
import { githubIssueClosingLine } from "./prTemplate.ts";
import { resolveGithubToken } from "./githubAuth.ts";
import { log } from "./log.ts";

const API = "https://api.cursor.com/v1";
const POLL_MS = 5_000;
const MAX_WAIT_MS = 25 * 60_000;
/** Heartbeat while waiting on Cloud Agent — avoid a silent 5s poll loop. */
const HEARTBEAT_MS = 30_000;

type CreateAgentResponse = {
  agent: { id: string; url?: string; latestRunId?: string };
  run: { id: string; status: string };
};

type RunResponse = {
  id: string;
  status: string;
  result?: string;
  git?: {
    branches?: Array<{
      repoUrl?: string;
      branch?: string;
      prUrl?: string;
    }>;
  };
};

/** Workspace override for the active coder instance (one workspace at a time). */
let cursorApiKeyOverride: string | undefined;

export function setCursorApiKeyOverride(key: string | undefined) {
  cursorApiKeyOverride = key?.trim() || undefined;
}

function resolveCursorApiKey(override?: string): string {
  const key =
    override?.trim() ||
    cursorApiKeyOverride ||
    process.env.CURSOR_API_KEY?.trim();
  if (!key) throw new Error("CURSOR_API_KEY is required for Cloud Agents coder");
  return key;
}

async function cursorFetch(
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const authHeader = `Basic ${Buffer.from(`${resolveCursorApiKey()}:`).toString("base64")}`;
  return fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: authHeader,
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
}

function normalizeRepoUrl(repoUrl: string): string {
  return repoUrl.replace(/\.git$/, "").replace(/\/$/, "");
}

/**
 * Branch Cloud Agents start from.
 * Explicit `CODER_STARTING_REF` wins, then the repo's GitHub default branch.
 * New repositories use `main`; that is the fallback when the default cannot be read.
 */
export async function resolveStartingRef(repoUrl: string): Promise<string> {
  const fromEnv = process.env.CODER_STARTING_REF?.trim();
  if (fromEnv) return fromEnv;

  const path = new URL(normalizeRepoUrl(repoUrl)).pathname.replace(/^\//, "");
  try {
    const token = resolveGithubToken();
    const res = await fetch(`https://api.github.com/repos/${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
    if (res.ok) {
      const data = (await res.json()) as { default_branch?: string };
      if (data.default_branch) return data.default_branch;
    }
  } catch {
    // fall through
  }
  return "main";
}

function buildPrompt({ task }: { task: string }): string {
  const criteria = deriveAcceptanceCriteria(task);
  const closes = githubIssueClosingLine(task);
  const verification = formatCriteriaFallbackSection(criteria);

  return [
    task,
    "",
    "## Control-plane requirements",
    "Implement the ticket in this repository.",
    "Open exactly one pull request when done (autoCreatePR is on).",
    closes
      ? `The FIRST line of the PR body MUST be exactly: ${closes}`
      : null,
    "PR body MUST also include this verification block verbatim:",
    verification,
    "If the brief has a Figma URL under Design context (MCP), call Figma MCP get_design_context on that URL before coding UI.",
    "Do not invent unrelated features.",
  ]
    .filter(Boolean)
    .join("\n");
}

async function fetchPrBody(prUrl: string): Promise<string> {
  const match = prUrl.match(
    /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/,
  );
  if (!match) return "";
  const [, owner, repo, number] = match;
  const token = resolveGithubToken();
  const res = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/pulls/${number}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    },
  );
  if (!res.ok) {
    throw new Error(`fetch PR body failed: ${res.status} ${await res.text()}`);
  }
  const data = (await res.json()) as { body?: string | null };
  return data.body ?? "";
}

async function waitForRun({
  agentId,
  runId,
  needPr,
}: {
  agentId: string;
  runId: string;
  needPr: boolean;
}): Promise<{ prUrl?: string; branch?: string }> {
  const started = Date.now();
  let lastStatus = "";
  let lastHeartbeat = 0;
  log.info("coder", "Waiting for the cloud coder to finish", {
    agentId,
    needPullRequest: needPr,
  });

  while (Date.now() - started < MAX_WAIT_MS) {
    const res = await cursorFetch(`/agents/${agentId}/runs/${runId}`);
    if (!res.ok) {
      throw new Error(`poll run failed: ${res.status} ${await res.text()}`);
    }
    const run = (await res.json()) as RunResponse;
    const branchEntry =
      run.git?.branches?.find((b) => b.prUrl) ?? run.git?.branches?.[0];
    const elapsedSec = Math.round((Date.now() - started) / 1000);

    if (run.status !== lastStatus) {
      log.info("coder", "Cloud coder update", {
        agentId,
        status: run.status,
        seconds: elapsedSec,
        hasPullRequest: Boolean(branchEntry?.prUrl),
      });
      lastStatus = run.status;
    } else if (Date.now() - lastHeartbeat >= HEARTBEAT_MS) {
      log.debug("coder", "Still waiting on the cloud coder", {
        agentId,
        status: run.status,
        seconds: elapsedSec,
      });
      lastHeartbeat = Date.now();
    }

    if (needPr && branchEntry?.prUrl) {
      log.info("coder", "Pull request showed up", {
        agentId,
        prUrl: branchEntry.prUrl,
        branch: branchEntry.branch ?? "unknown",
        seconds: elapsedSec,
      });
      return {
        prUrl: branchEntry.prUrl,
        branch: branchEntry.branch ?? "unknown",
      };
    }

    if (
      run.status === "ERROR" ||
      run.status === "CANCELLED" ||
      run.status === "EXPIRED"
    ) {
      throw new Error(
        `Cloud Agent run ${run.status}: ${run.result ?? "no result"}`,
      );
    }

    if (run.status === "FINISHED") {
      if (needPr && !branchEntry?.prUrl) {
        throw new Error(
          `Cloud Agent finished without PR: ${run.result ?? "no result"}`,
        );
      }
      log.info("coder", "Cloud coder finished", {
        agentId,
        prUrl: branchEntry?.prUrl ?? null,
        branch: branchEntry?.branch ?? null,
        seconds: elapsedSec,
      });
      return {
        ...(branchEntry?.prUrl ? { prUrl: branchEntry.prUrl } : {}),
        ...(branchEntry?.branch ? { branch: branchEntry.branch } : {}),
      };
    }

    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  throw new Error(`Cloud Agent timed out after ${MAX_WAIT_MS}ms`);
}

export function canUseCloudAgentsCoder(apiKey?: string): boolean {
  return Boolean(
    apiKey?.trim() ||
      cursorApiKeyOverride ||
      process.env.CURSOR_API_KEY?.trim(),
  );
}

/** Coder bound to a specific API key (workspace override). */
export function createCloudAgentsCoder({
  apiKey,
}: {
  apiKey?: string;
} = {}): CoderPort {
  return {
    async startTask(args) {
      const prev = cursorApiKeyOverride;
      setCursorApiKeyOverride(apiKey ?? prev);
      try {
        return await cloudAgentsCoder.startTask(args);
      } finally {
        setCursorApiKeyOverride(prev);
      }
    },
    async followUp(args) {
      const prev = cursorApiKeyOverride;
      setCursorApiKeyOverride(apiKey ?? prev);
      try {
        return await cloudAgentsCoder.followUp(args);
      } finally {
        setCursorApiKeyOverride(prev);
      }
    },
  };
}

type AgentUsageReport = {
  usage: {
    totalTokens: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
  };
  cost: {
    rawCostCents: number;
    chargedCents: number;
  };
};

/**
 * Fetch real usage + billed cost from Cloud Agents.
 * Prefer `cost.chargedCents` / `rawCostCents` over guessing USD.
 * Cost can lag briefly after a run finishes — retry once if still empty.
 */
async function fetchAgentUsage({
  agentId,
  runId,
}: {
  agentId: string;
  runId: string;
}): Promise<AgentUsageReport | undefined> {
  const once = async (): Promise<AgentUsageReport | undefined> => {
    const res = await cursorFetch(
      `/agents/${agentId}/usage?runId=${encodeURIComponent(runId)}`,
    );
    if (!res.ok) {
      log.warn("coder", "Could not read usage or cost", {
        agentId,
        status: res.status,
      });
      return undefined;
    }
    const data = (await res.json()) as {
      totalUsage?: {
        totalTokens?: number;
        inputTokens?: number;
        outputTokens?: number;
        cacheReadTokens?: number;
        cacheWriteTokens?: number;
      };
      cost?: { rawCostCents?: number; chargedCents?: number };
    };
    const u = data.totalUsage;
    return {
      usage: {
        totalTokens: u?.totalTokens ?? 0,
        inputTokens: u?.inputTokens ?? 0,
        outputTokens: u?.outputTokens ?? 0,
        cacheReadTokens: u?.cacheReadTokens ?? 0,
        cacheWriteTokens: u?.cacheWriteTokens ?? 0,
      },
      cost: {
        rawCostCents: data.cost?.rawCostCents ?? 0,
        chargedCents: data.cost?.chargedCents ?? 0,
      },
    };
  };

  try {
    let report = await once();
    const empty =
      !report ||
      (report.cost.chargedCents <= 0 &&
        report.cost.rawCostCents <= 0 &&
        report.usage.totalTokens <= 0);
    if (empty) {
      await new Promise((r) => setTimeout(r, 3_000));
      report = (await once()) ?? report;
    }
    if (!report) return undefined;

    log.info("coder", "Usage and cost for this run", {
      agentId,
      ...report.usage,
      chargedCents: report.cost.chargedCents,
      rawCostCents: report.cost.rawCostCents,
    });
    return report;
  } catch (error) {
    log.warn("coder", "Could not read usage or cost", {
      agentId,
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}

export const cloudAgentsCoder: CoderPort = {
  async startTask({ repoUrl, task }) {
    const url = normalizeRepoUrl(repoUrl);
    const startingRef = await resolveStartingRef(url);
    const prompt = buildPrompt({ task });

    log.info("coder", "Starting the cloud coder", {
      repoUrl: url,
      baseBranch: startingRef,
      task: task.replace(/\s+/g, " ").slice(0, 100),
    });

    const createRes = await cursorFetch("/agents", {
      method: "POST",
      body: JSON.stringify({
        prompt: { text: prompt },
        repos: [{ url, startingRef }],
        autoCreatePR: true,
        skipReviewerRequest: true,
        name: task.replace(/\s+/g, " ").slice(0, 100),
      }),
    });

    if (!createRes.ok) {
      throw new Error(
        `create Cloud Agent failed: ${createRes.status} ${await createRes.text()}`,
      );
    }

    const created = (await createRes.json()) as CreateAgentResponse;
    log.info("coder", "Cloud coder is running", {
      agentId: created.agent.id,
      url: created.agent.url ?? null,
    });

    const { prUrl, branch } = await waitForRun({
      agentId: created.agent.id,
      runId: created.run.id,
      needPr: true,
    });

    if (!prUrl) throw new Error("Cloud Agent returned no PR URL");

    const report = await fetchAgentUsage({
      agentId: created.agent.id,
      runId: created.run.id,
    });

    const prBody = await fetchPrBody(prUrl);
    return {
      prUrl,
      prBody,
      branch: branch ?? "unknown",
      agentId: created.agent.id,
      ...(report?.usage ? { usage: report.usage } : {}),
      ...(report?.cost ? { cost: report.cost } : {}),
    };
  },

  async followUp({ repoUrl, branch, comment, agentId, prUrl }) {
    const url = normalizeRepoUrl(repoUrl);
    const promptText = [
      "Follow-up on the existing PR/branch.",
      "Push commits to this branch; do not open a second PR.",
      comment,
    ].join("\n");

    log.info("coder", "Asking the cloud coder to follow up", {
      repoUrl: url,
      branch,
      prUrl: prUrl ?? null,
      comment: comment.slice(0, 100),
      continuingAgent: Boolean(agentId),
    });

    if (agentId) {
      const followRes = await cursorFetch(`/agents/${agentId}/runs`, {
        method: "POST",
        body: JSON.stringify({ prompt: { text: promptText } }),
      });
      if (!followRes.ok) {
        throw new Error(
          `Cloud Agent follow-up failed: ${followRes.status} ${await followRes.text()}`,
        );
      }
      const created = (await followRes.json()) as { run: { id: string } };
      log.info("coder", "Follow-up started on the same agent", {
        agentId,
        runId: created.run.id,
      });
      await waitForRun({
        agentId,
        runId: created.run.id,
        needPr: false,
      });
      return { pushed: true as const };
    }

    const createRes = await cursorFetch("/agents", {
      method: "POST",
      body: JSON.stringify({
        prompt: { text: promptText },
        repos: prUrl
          ? [{ url, prUrl }]
          : [{ url, startingRef: branch }],
        workOnCurrentBranch: !prUrl,
        autoCreatePR: false,
        skipReviewerRequest: true,
        name: `follow-up ${branch}`.slice(0, 100),
      }),
    });

    if (!createRes.ok) {
      throw new Error(
        `create Cloud Agent follow-up failed: ${createRes.status} ${await createRes.text()}`,
      );
    }

    const created = (await createRes.json()) as CreateAgentResponse;
    log.info("coder", "Follow-up started with a new agent", {
      agentId: created.agent.id,
    });
    await waitForRun({
      agentId: created.agent.id,
      runId: created.run.id,
      needPr: false,
    });
    return { pushed: true as const };
  },
};
