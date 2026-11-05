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

/** Marker the manager watches for mid-run product questions. */
export const ASK_HUMAN_MARK = "ASK_HUMAN:";

export function parseAskHuman(text: string | undefined | null): string | null {
  if (!text) return null;
  const idx = text.indexOf(ASK_HUMAN_MARK);
  if (idx < 0) return null;
  const rest = text.slice(idx + ASK_HUMAN_MARK.length).trim();
  const line = rest.split(/\n/)[0]?.trim() || rest.trim();
  return line.slice(0, 500) || null;
}

function buildPrompt({
  task,
  phase,
}: {
  task: string;
  phase: "plan" | "implement";
}): string {
  const criteria = deriveAcceptanceCriteria(task);
  const closes = githubIssueClosingLine(task);
  const agentVerification = formatCriteriaFallbackSection(criteria);

  if (phase === "plan") {
    return [
      task,
      "",
      "## Control-plane: Plan mode",
      "Explore the repository and draft a concrete implementation plan.",
      "Do not open a PR and do not make large code changes yet.",
      "Cover approach, files likely touched, risks, and open questions.",
      "If the brief references external tools (design links, docs, etc.), use available MCPs when helpful.",
      "",
      "## If you need a human decision",
      `Do not invent product preferences. End the run with a single line starting with ${ASK_HUMAN_MARK} followed by one clear question.`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  return [
    task,
    "",
    "## Control-plane requirements",
    "Implement the ticket in this repository.",
    "Open exactly one pull request when done (autoCreatePR is on).",
    closes
      ? `The FIRST line of the PR body MUST be exactly: ${closes}`
      : null,
    "PR body MUST include this acceptance checklist:",
    agentVerification,
    "PR body MUST also include a filled ## Verification section (band + commands or files checked).",
    "Before opening the PR: run an internal matt-pocock-code-review (Spec + Standards) on your diff; fix findings yourself; only then open the PR.",
    "Do not ask the human about Spec/Standards findings — iterate until clean, then open the PR.",
    "A separate manager defense review will run after the PR opens — do not claim ready if Verification is empty.",
    "If the brief references external tools (design links, docs, etc.), use available MCPs when helpful.",
    "Do not invent unrelated features.",
    "",
    "## If you need a human decision",
    `Do not invent product preferences. End the run with a single line starting with ${ASK_HUMAN_MARK} followed by one clear question.`,
    "Example:",
    `${ASK_HUMAN_MARK} Should the checkout CTA be blue or green?`,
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
}): Promise<{
  prUrl?: string;
  branch?: string;
  needsHuman?: { question: string };
  resultText?: string;
}> {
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
    const ask = parseAskHuman(run.result);

    if (run.status !== lastStatus) {
      log.info("coder", "Cloud coder update", {
        agentId,
        status: run.status,
        seconds: elapsedSec,
        hasPullRequest: Boolean(branchEntry?.prUrl),
        askHuman: Boolean(ask),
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

    if (needPr && branchEntry?.prUrl && !ask) {
      log.info("coder", "Pull request showed up", {
        agentId,
        prUrl: branchEntry.prUrl,
        branch: branchEntry.branch ?? "unknown",
        seconds: elapsedSec,
      });
      return {
        prUrl: branchEntry.prUrl,
        branch: branchEntry.branch ?? "unknown",
        resultText: run.result,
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
      if (ask) {
        log.info("coder", "Cloud coder needs a human decision", {
          agentId,
          question: ask.slice(0, 120),
          seconds: elapsedSec,
        });
        return {
          ...(branchEntry?.prUrl ? { prUrl: branchEntry.prUrl } : {}),
          ...(branchEntry?.branch ? { branch: branchEntry.branch } : {}),
          needsHuman: { question: ask },
          resultText: run.result,
        };
      }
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
        resultText: run.result,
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
    async steer(args) {
      const prev = cursorApiKeyOverride;
      setCursorApiKeyOverride(apiKey ?? prev);
      try {
        return await cloudAgentsCoder.steer(args);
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
    // Cost often lags after FINISHED — retry with backoff before giving up.
    const waitsMs = [0, 3_000, 8_000, 15_000];
    let report: AgentUsageReport | undefined;
    for (const wait of waitsMs) {
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      report = (await once()) ?? report;
      const empty =
        !report ||
        (report.cost.chargedCents <= 0 &&
          report.cost.rawCostCents <= 0 &&
          report.usage.totalTokens <= 0);
      if (!empty) break;
    }
    if (!report) return undefined;

    const stillEmpty =
      report.cost.chargedCents <= 0 &&
      report.cost.rawCostCents <= 0 &&
      report.usage.totalTokens <= 0;
    if (stillEmpty) {
      log.warn("coder", "Usage API still empty after retries — reconcile vs Cursor dashboard", {
        agentId,
        runId,
      });
    }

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

function modelPayload(modelId?: string): { model?: { id: string } } {
  const id = modelId?.trim();
  return id ? { model: { id } } : {};
}

export const cloudAgentsCoder: CoderPort = {
  async startTask({ repoUrl, task, modelId, mode = "agent", startingRef: startingRefOverride }) {
    const url = normalizeRepoUrl(repoUrl);
    const startingRef =
      startingRefOverride?.trim() || (await resolveStartingRef(url));
    const planFirst = mode === "plan";
    const prompt = buildPrompt({
      task,
      phase: planFirst ? "plan" : "implement",
    });

    log.info("coder", "Starting the cloud coder", {
      repoUrl: url,
      baseBranch: startingRef,
      mode: planFirst ? "plan" : "agent",
      modelId: modelId?.trim() || "(cursor-default)",
      task: task.replace(/\s+/g, " ").slice(0, 100),
    });

    const createRes = await cursorFetch("/agents", {
      method: "POST",
      body: JSON.stringify({
        prompt: { text: prompt },
        repos: [{ url, startingRef }],
        autoCreatePR: true,
        skipReviewerRequest: true,
        mode: planFirst ? "plan" : "agent",
        name: task.replace(/\s+/g, " ").slice(0, 100),
        ...modelPayload(modelId),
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
      runId: created.run.id,
      mode: planFirst ? "plan" : "agent",
    });

    let runId = created.run.id;
    let final = await waitForRun({
      agentId: created.agent.id,
      runId,
      // Plan phase should finish without requiring a PR.
      needPr: !planFirst,
    });

    if (final.needsHuman) {
      const report = await fetchAgentUsage({
        agentId: created.agent.id,
        runId,
      });
      return {
        branch: final.branch ?? "unknown",
        agentId: created.agent.id,
        ...(created.agent.url ? { agentUrl: created.agent.url } : {}),
        activeRunId: runId,
        ...(final.prUrl ? { prUrl: final.prUrl } : {}),
        needsHuman: final.needsHuman,
        ...(report?.usage ? { usage: report.usage } : {}),
        ...(report?.cost ? { cost: report.cost } : {}),
      };
    }

    // After planning, switch to agent mode and implement on the same agent.
    if (planFirst) {
      log.info("coder", "Plan finished — asking coder to implement", {
        agentId: created.agent.id,
      });
      const implementPrompt = [
        buildPrompt({ task, phase: "implement" }),
        "",
        "## After planning",
        "Implement the plan you just drafted. Open exactly one PR when done.",
      ].join("\n");

      const followRes = await cursorFetch(`/agents/${created.agent.id}/runs`, {
        method: "POST",
        body: JSON.stringify({
          prompt: { text: implementPrompt },
          mode: "agent",
          ...modelPayload(modelId),
        }),
      });
      if (!followRes.ok) {
        throw new Error(
          `Cloud Agent implement follow-up failed: ${followRes.status} ${await followRes.text()}`,
        );
      }
      const followed = (await followRes.json()) as { run: { id: string } };
      runId = followed.run.id;
      final = await waitForRun({
        agentId: created.agent.id,
        runId,
        needPr: true,
      });

      if (final.needsHuman) {
        const report = await fetchAgentUsage({
          agentId: created.agent.id,
          runId,
        });
        return {
          branch: final.branch ?? "unknown",
          agentId: created.agent.id,
          ...(created.agent.url ? { agentUrl: created.agent.url } : {}),
          activeRunId: runId,
          ...(final.prUrl ? { prUrl: final.prUrl } : {}),
          needsHuman: final.needsHuman,
          ...(report?.usage ? { usage: report.usage } : {}),
          ...(report?.cost ? { cost: report.cost } : {}),
        };
      }
    }

    const report = await fetchAgentUsage({
      agentId: created.agent.id,
      runId,
    });

    if (!final.prUrl) throw new Error("Cloud Agent returned no PR URL");

    const prBody = await fetchPrBody(final.prUrl);
    return {
      prUrl: final.prUrl,
      prBody,
      branch: final.branch ?? "unknown",
      agentId: created.agent.id,
      ...(created.agent.url ? { agentUrl: created.agent.url } : {}),
      activeRunId: runId,
      ...(report?.usage ? { usage: report.usage } : {}),
      ...(report?.cost ? { cost: report.cost } : {}),
    };
  },

  async followUp({
    repoUrl,
    branch,
    comment,
    agentId,
    prUrl,
    modelId,
    mode,
  }) {
    const url = normalizeRepoUrl(repoUrl);
    const promptText = [
      "Follow-up on the existing PR/branch.",
      "Push commits to this branch; do not open a second PR.",
      comment,
      "",
      `If you still need a human decision, end with ${ASK_HUMAN_MARK} and one clear question.`,
    ].join("\n");

    log.info("coder", "Asking the cloud coder to follow up", {
      repoUrl: url,
      branch,
      prUrl: prUrl ?? null,
      mode: mode ?? "agent",
      modelId: modelId?.trim() || "(cursor-default)",
      comment: comment.slice(0, 100),
      continuingAgent: Boolean(agentId),
    });

    if (agentId) {
      const followRes = await cursorFetch(`/agents/${agentId}/runs`, {
        method: "POST",
        body: JSON.stringify({
          prompt: { text: promptText },
          ...(mode ? { mode } : {}),
          ...modelPayload(modelId),
        }),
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
      const waited = await waitForRun({
        agentId,
        runId: created.run.id,
        needPr: false,
      });
      return {
        pushed: true as const,
        ...(waited.needsHuman ? { needsHuman: waited.needsHuman } : {}),
      };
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
        ...(mode ? { mode } : {}),
        ...modelPayload(modelId),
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
    const waited = await waitForRun({
      agentId: created.agent.id,
      runId: created.run.id,
      needPr: false,
    });
    return {
      pushed: true as const,
      ...(waited.needsHuman ? { needsHuman: waited.needsHuman } : {}),
    };
  },

  async steer({ agentId, text }) {
    const promptText = text.trim();
    if (!promptText) {
      throw new Error("steer requires non-empty text");
    }
    log.info("coder", "Steering the cloud coder", {
      agentId,
      preview: promptText.slice(0, 100),
    });
    const res = await cursorFetch(`/agents/${agentId}/runs`, {
      method: "POST",
      body: JSON.stringify({
        prompt: { text: promptText },
        delivery: "steer",
      }),
    });
    if (res.status === 403) {
      throw new Error(
        "Cloud Agent steer unavailable on this account (403) — use followUp when the run is idle",
      );
    }
    if (!res.ok) {
      throw new Error(
        `Cloud Agent steer failed: ${res.status} ${await res.text()}`,
      );
    }
    const data = (await res.json()) as {
      delivery?: "steered" | "queued";
    };
    const delivery = data.delivery === "queued" ? "queued" : "steered";
    log.info("coder", "Steer delivered", { agentId, delivery });
    return { delivery };
  },
};
