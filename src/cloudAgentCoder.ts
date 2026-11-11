/**
 * Cloud Agent Coder — the hosted Cursor Cloud Agent that opens the pull request.
 * CloudAgentCoderPort backed by Cursor Cloud Agents API (v1): creates an agent with
 * autoCreatePR, polls until a PR URL appears.
 */
import "dotenv/config";
import type { CloudAgentCoderPort } from "./ports.ts";
import {
  deriveAcceptanceCriteria,
  formatCriteriaFallbackSection,
} from "./acceptance.ts";
import { buildPrBody, githubIssueClosingLine } from "./prTemplate.ts";
import { githubApiFetch } from "./githubApi.ts";
import { resolveGithubToken } from "./githubAuth.ts";
import { createPullRequest } from "./githubDeskOps.ts";
import { log } from "./log.ts";
import { unarchiveCloudAgent } from "./cloudAgentPrune.ts";
import {
  assertCanStartCloudAgent,
  waiveCloudAgentCap,
  assertCodingTask,
  latestAgentIdForTicket,
  recordCloudAgentStart,
  resolveFollowUpAgentId,
  taskRequestsFreshCloudAgent,
} from "./cloudAgentLedger.ts";
import {
  cloudAgentReuseFromBinding,
  ensureCloudAgentUnarchived,
  loadWorkspaceJobRecords,
  rememberedCloudAgentBinding,
  resolveExistingCloudAgentForTicket,
} from "./jobArchive.ts";
import {
  prBodyHasHeavyMattVerification,
  type VerifyBand,
} from "./verifyContract.ts";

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
let cloudAgentCoderApiKeyOverride: string | undefined;

export function setCursorApiKeyOverride(key: string | undefined) {
  cloudAgentCoderApiKeyOverride = key?.trim() || undefined;
}

function resolveCursorApiKey(override?: string): string {
  const key =
    override?.trim() ||
    cloudAgentCoderApiKeyOverride ||
    process.env.CLOUD_AGENT_CODER_API_KEY?.trim();
  if (!key) throw new Error("CLOUD_AGENT_CODER_API_KEY is required for Cloud Agents coder");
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
 * Explicit `CLOUD_AGENT_CODER_STARTING_REF` wins, then the repo's GitHub default branch.
 * New repositories use `main`; that is the fallback when the default cannot be read.
 */
export async function resolveStartingRef(repoUrl: string): Promise<string> {
  const fromEnv = process.env.CLOUD_AGENT_CODER_STARTING_REF?.trim();
  if (fromEnv) return fromEnv;

  const path = new URL(normalizeRepoUrl(repoUrl)).pathname.replace(/^\//, "");
  try {
    const token = resolveGithubToken();
    const res = await githubApiFetch(`https://api.github.com/repos/${path}`, {
      token,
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

/** Light/standard tickets auto-open PR on agent create; heavy waits until Matt is clean. */
export function autoCreatePrOnAgentStart(verifyBand?: VerifyBand): boolean {
  return verifyBand !== "heavy";
}

function buildPrompt({
  task,
  phase,
  verifyBand,
}: {
  task: string;
  phase: "plan" | "implement";
  verifyBand?: VerifyBand;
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

  const autoPr = autoCreatePrOnAgentStart(verifyBand);
  return [
    task,
    "",
    "## Control-plane requirements",
    "Implement the ticket in this repository.",
    autoPr
      ? "Open exactly one pull request when done (autoCreatePR is on)."
      : "autoCreatePR is OFF until pre-PR Matt Spec+Standards is clean — do not open a PR before that loop finishes.",
    closes
      ? `The FIRST line of the PR body MUST be exactly: ${closes}`
      : null,
    "PR body MUST use the repo `.github/pull_request_template.md` when present; otherwise use Summary, Product requirements, How to test, Test cases, Checklist, and ## Verification.",
    "PR body MUST include this acceptance checklist (under Product requirements or Agent verification):",
    agentVerification,
    "PR body MUST include a filled ## Verification section (band + commands or files checked).",
    "Follow the ## Verify band section in this brief exactly — heavy requires matt-pocock-code-review before open; light skips that phase.",
    "Opening the pull request is the LAST step of your sequence. Do not open the PR until the Verify band phase is complete.",
    "A separate manager quality gate will run after the PR opens — do not claim ready if Verification is empty.",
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
  const res = await githubApiFetch(
    `https://api.github.com/repos/${owner}/${repo}/pulls/${number}`,
    { token },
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

export function canUseCloudAgentCoder(apiKey?: string): boolean {
  return Boolean(
    apiKey?.trim() ||
      cloudAgentCoderApiKeyOverride ||
      process.env.CLOUD_AGENT_CODER_API_KEY?.trim(),
  );
}

/** Coder bound to a specific API key (workspace override). */
export function createCloudAgentCoder({
  apiKey,
}: {
  apiKey?: string;
} = {}): CloudAgentCoderPort {
  return {
    async startTask(args) {
      const prev = cloudAgentCoderApiKeyOverride;
      setCursorApiKeyOverride(apiKey ?? prev);
      try {
        return await cloudAgentCoder.startTask(args);
      } finally {
        setCursorApiKeyOverride(prev);
      }
    },
    async followUp(args) {
      const prev = cloudAgentCoderApiKeyOverride;
      setCursorApiKeyOverride(apiKey ?? prev);
      try {
        return await cloudAgentCoder.followUp(args);
      } finally {
        setCursorApiKeyOverride(prev);
      }
    },
    async steer(args) {
      const prev = cloudAgentCoderApiKeyOverride;
      setCursorApiKeyOverride(apiKey ?? prev);
      try {
        return await cloudAgentCoder.steer(args);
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

type RunWaitResult = Awaited<ReturnType<typeof waitForRun>>;

async function followUpRun({
  agentId,
  promptText,
  modelId,
  needPr,
}: {
  agentId: string;
  promptText: string;
  modelId?: string;
  needPr: boolean;
}): Promise<RunWaitResult & { runId: string }> {
  const followRes = await cursorFetch(`/agents/${agentId}/runs`, {
    method: "POST",
    body: JSON.stringify({
      prompt: { text: promptText },
      mode: "agent",
      ...modelPayload(modelId),
    }),
  });
  if (!followRes.ok) {
    throw new Error(
      `Cloud Agent follow-up failed: ${followRes.status} ${await followRes.text()}`,
    );
  }
  const followed = (await followRes.json()) as { run: { id: string } };
  const waited = await waitForRun({
    agentId,
    runId: followed.run.id,
    needPr,
  });
  return { runId: followed.run.id, ...waited };
}

const HEAVY_MATT_PR_BODY_FIXUPS = 2;

const HEAVY_MATT_NEEDS_HUMAN =
  "PR ## Verification must show pre-PR Matt Spec+Standards completion (heavy band). Update the PR body or finish Matt on the branch.";

/** Exported for unit tests — heavy band must not treat the PR as ready without Matt evidence. */
export function heavyBandPrMattVerificationReady(prBody: string): boolean {
  return prBodyHasHeavyMattVerification(prBody);
}

async function ensureHeavyMattVerificationOnPr(input: {
  agentId: string;
  modelId?: string;
  prUrl: string;
  final: RunWaitResult;
  runId: string;
}): Promise<{ final: RunWaitResult; runId: string }> {
  let { final, runId } = input;
  for (let attempt = 0; attempt <= HEAVY_MATT_PR_BODY_FIXUPS; attempt++) {
    const prBody = await fetchPrBody(input.prUrl);
    if (heavyBandPrMattVerificationReady(prBody)) {
      return { final, runId };
    }
    if (attempt >= HEAVY_MATT_PR_BODY_FIXUPS) {
      log.warn("coder", "Heavy band PR missing Matt Verification after fixups", {
        agentId: input.agentId,
        prUrl: input.prUrl,
      });
      return {
        final: {
          ...final,
          prUrl: input.prUrl,
          needsHuman: { question: HEAVY_MATT_NEEDS_HUMAN },
        },
        runId,
      };
    }
    log.info("coder", "Heavy band — ask coder to fill Matt Verification on PR", {
      agentId: input.agentId,
      attempt: attempt + 1,
    });
    const fixed = await followUpRun({
      agentId: input.agentId,
      promptText: [
        "The pull request body is missing filled ## Verification for heavy-band pre-PR Matt.",
        "Required: Spec and Standards lines with real summaries (not placeholders), or explicit completed pre-PR Matt review.",
        "",
        "Run matt-pocock-code-review on your diff vs main if needed, then update the existing PR description only.",
        "Do not open a second pull request.",
      ].join("\n"),
      modelId: input.modelId,
      needPr: false,
    });
    runId = fixed.runId;
    final = { ...final, ...fixed, prUrl: input.prUrl };
    if (fixed.needsHuman) {
      return { final, runId };
    }
  }
  return { final, runId };
}

/** Prefer factory GITHUB_TOKEN PR create when Cloud Agent left the branch without a PR. */
export function deriveFactoryPrTitle(task: string): string {
  const stripped = task
    .replace(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#\d+\s*:\s*/i, "")
    .replace(/^GH-\d+\s*:\s*/i, "")
    .trim();
  const line =
    stripped
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith("#")) || "Factory PR";
  return line.slice(0, 72);
}

async function ensurePrViaFactoryToken(input: {
  repoUrl: string;
  branch: string;
  task: string;
  resultText?: string;
}): Promise<{ prUrl: string; number: number; created: boolean }> {
  const base = await resolveStartingRef(input.repoUrl);
  const { prBody } = buildPrBody({ task: input.task, template: null });
  const verificationHint = input.resultText?.includes("## Verification")
    ? `\n\n${input.resultText.slice(
        input.resultText.indexOf("## Verification"),
        input.resultText.indexOf("## Verification") + 1200,
      )}`
    : "";
  const body = [
    prBody,
    verificationHint,
    "",
    "_PR opened by agent-sdlc with GITHUB_TOKEN after Cloud Agent finished (autoCreatePR off / agent could not open PR)._",
  ]
    .filter(Boolean)
    .join("\n");
  return createPullRequest({
    repoUrl: input.repoUrl,
    head: input.branch,
    base,
    title: deriveFactoryPrTitle(input.task),
    body,
  });
}

/** Heavy band: implement + Matt on branch first; factory opens the PR last via GITHUB_TOKEN. */
async function openPullRequestAfterHeavyMatt(input: {
  verifyBand?: VerifyBand;
  agentId: string;
  repoUrl: string;
  task: string;
  modelId?: string;
  final: RunWaitResult;
  runId: string;
}): Promise<{ final: RunWaitResult; runId: string }> {
  if (autoCreatePrOnAgentStart(input.verifyBand)) {
    // Light/standard: agent usually opened the PR; if not, factory still opens it.
    if (!input.final.prUrl && input.final.branch) {
      try {
        const opened = await ensurePrViaFactoryToken({
          repoUrl: input.repoUrl,
          branch: input.final.branch,
          task: input.task,
          ...(input.final.resultText
            ? { resultText: input.final.resultText }
            : {}),
        });
        log.info("coder", "Factory opened PR after agent finished without one", {
          ticket: deriveFactoryPrTitle(input.task).slice(0, 60),
          prUrl: opened.prUrl,
          created: opened.created,
        });
        return {
          final: { ...input.final, prUrl: opened.prUrl },
          runId: input.runId,
        };
      } catch (error) {
        log.warn("coder", "Factory PR create failed after light/standard run", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return { final: input.final, runId: input.runId };
  }
  if (input.verifyBand !== "heavy") {
    return { final: input.final, runId: input.runId };
  }

  let { final, runId } = input;

  if (final.prUrl) {
    return ensureHeavyMattVerificationOnPr({
      agentId: input.agentId,
      modelId: input.modelId,
      prUrl: final.prUrl,
      final,
      runId,
    });
  }

  if (!final.branch) {
    throw new Error(
      "Heavy verify band: Cloud Agent finished without a branch or PR URL",
    );
  }

  log.info("coder", "Heavy verify band — factory opening PR after pre-PR Matt", {
    agentId: input.agentId,
    branch: final.branch,
  });

  try {
    const opened = await ensurePrViaFactoryToken({
      repoUrl: input.repoUrl,
      branch: final.branch,
      task: input.task,
      ...(final.resultText ? { resultText: final.resultText } : {}),
    });
    final = { ...final, prUrl: opened.prUrl };
    log.info("coder", "Factory opened PR", {
      prUrl: opened.prUrl,
      created: opened.created,
    });
  } catch (error) {
    // Last resort: ask the Cloud Agent (often fails with integration permissions).
    log.warn("coder", "Factory PR create failed — asking Cloud Agent", {
      error: error instanceof Error ? error.message : String(error),
    });
    const openPrompt = [
      "Pre-PR work on this branch should be complete:",
      "checks green, matt-pocock-code-review Spec+Standards clean, ## Verification drafted.",
      "",
      "Open exactly one pull request now (last step).",
      "PR body MUST include filled ## Verification (band heavy, Spec + Standards summary).",
      "If a PR already exists for this branch, update its body — do not open a second PR.",
      "",
      "Brief reminder:",
      input.task.slice(0, 4000),
    ].join("\n");
    try {
      const opened = await followUpRun({
        agentId: input.agentId,
        promptText: openPrompt,
        modelId: input.modelId,
        needPr: true,
      });
      runId = opened.runId;
      final = opened;
    } catch (agentError) {
      throw new Error(
        [
          "Could not open PR automatically.",
          `Factory GITHUB_TOKEN: ${error instanceof Error ? error.message : String(error)}`,
          `Cloud Agent: ${agentError instanceof Error ? agentError.message : String(agentError)}`,
          "Give GITHUB_TOKEN Pull requests: Read and write on this repo (fine-grained), then retry.",
        ].join("\n"),
      );
    }
  }

  if (final.needsHuman) {
    return { final, runId };
  }
  if (!final.prUrl) {
    throw new Error(
      "Heavy verify band: still no PR URL after factory + agent open attempts",
    );
  }

  return ensureHeavyMattVerificationOnPr({
    agentId: input.agentId,
    modelId: input.modelId,
    prUrl: final.prUrl,
    final,
    runId,
  });
}

/** `owner/repo#N: …` so the spend meter can attribute runs from the agent list. */
function agentName(text: string, ticketId?: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const named =
    ticketId && !flat.startsWith(ticketId) ? `${ticketId}: ${flat}` : flat;
  return named.slice(0, 100);
}

export const cloudAgentCoder: CloudAgentCoderPort = {
  async startTask({
    repoUrl,
    task,
    modelId,
    mode = "agent",
    startingRef: startingRefOverride,
    verifyBand,
    ticketId,
    allowNewCloudAgent,
    preferAgentId,
    stackedPrLayer,
  }) {
    assertCodingTask(task);
    const url = normalizeRepoUrl(repoUrl);
    const startingRef =
      startingRefOverride?.trim() || (await resolveStartingRef(url));
    const planFirst = mode === "plan";
    const autoCreatePR = autoCreatePrOnAgentStart(verifyBand);
    const prompt = buildPrompt({
      task,
      phase: planFirst ? "plan" : "implement",
      verifyBand,
    });

    const mayCreateNew =
      allowNewCloudAgent ?? taskRequestsFreshCloudAgent(task);
    if (ticketId && !mayCreateNew) {
      const jobs = await loadWorkspaceJobRecords();
      const existing = await resolveExistingCloudAgentForTicket(
        ticketId,
        jobs,
        preferAgentId,
      );
      if (existing) {
        const binding = rememberedCloudAgentBinding(jobs, ticketId);
        const { workBranch, reusePr } = cloudAgentReuseFromBinding({
          binding,
          startingRef,
          startingRefOverride,
          stackedPrLayer,
        });
        await ensureCloudAgentUnarchived(existing);
        log.info("coder", "Continuing on existing Cloud Agent instead of creating", {
          ticketId,
          agentId: existing,
          branch: workBranch,
          reusePr: reusePr ?? null,
          stackedPrLayer: stackedPrLayer ?? null,
        });
        let continued = await cloudAgentCoder.followUp({
          repoUrl: url,
          branch: workBranch,
          comment: [
            "Continue this ticket on the existing Cloud Agent.",
            "Do not create a second Cloud Agent.",
            ...(reusePr
              ? ["Stay on the existing PR — do not open a second PR."]
              : stackedPrLayer != null && stackedPrLayer > 1
                ? [
                    `Stack layer ${stackedPrLayer}: open this layer's PR on branch \`${workBranch}\` — do not reuse layer 1's PR.`,
                  ]
                : []),
            "",
            prompt,
          ].join("\n"),
          agentId: existing,
          ticketId,
          mode: planFirst ? "plan" : "agent",
          ...(reusePr ? { prUrl: reusePr } : {}),
          ...(modelId ? { modelId } : {}),
        });
        if (continued.needsHuman) {
          return {
            branch: continued.branch ?? startingRef,
            agentId: existing,
            needsHuman: continued.needsHuman,
          };
        }

        let final: RunWaitResult = {
          branch: continued.branch ?? workBranch,
          ...(continued.prUrl || reusePr
            ? { prUrl: continued.prUrl || reusePr }
            : {}),
        };
        let runId = "continued";

        if (planFirst) {
          const implementPrompt = [
            buildPrompt({ task, phase: "implement", verifyBand }),
            "",
            "## After planning",
            autoCreatePR
              ? "Implement the plan you just drafted. Open exactly one PR when done."
              : "Implement the plan you just drafted. Finish Matt Spec+Standards before opening a PR.",
          ].join("\n");
          const implemented = await followUpRun({
            agentId: existing,
            promptText: implementPrompt,
            modelId,
            needPr: autoCreatePR,
          });
          runId = implemented.runId;
          final = implemented;
          if (final.needsHuman) {
            return {
              branch: final.branch ?? startingRef,
              agentId: existing,
              needsHuman: final.needsHuman,
            };
          }
        }

        ({ final, runId } = await openPullRequestAfterHeavyMatt({
          verifyBand,
          agentId: existing,
          repoUrl: url,
          task,
          modelId,
          final,
          runId,
        }));

        if (final.needsHuman) {
          return {
            branch: final.branch ?? startingRef,
            agentId: existing,
            needsHuman: final.needsHuman,
          };
        }
        if (!final.prUrl) {
          throw new Error(
            "Continued on the existing Cloud Agent but got neither PR nor ASK_HUMAN",
          );
        }
        const prBody = await fetchPrBody(final.prUrl);
        return {
          prUrl: final.prUrl,
          prBody,
          branch: final.branch ?? startingRef,
          agentId: existing,
        };
      }
    }

    if (ticketId) {
      if (mayCreateNew) await waiveCloudAgentCap(ticketId);
      await assertCanStartCloudAgent(ticketId);
    }

    log.info("coder", "Starting the cloud coder", {
      repoUrl: url,
      baseBranch: startingRef,
      mode: planFirst ? "plan" : "agent",
      modelId: modelId?.trim() || "(cursor-default)",
      verifyBand: verifyBand ?? "(default-light)",
      autoCreatePR,
      task: task.replace(/\s+/g, " ").slice(0, 100),
    });

    const createRes = await cursorFetch("/agents", {
      method: "POST",
      body: JSON.stringify({
        prompt: { text: prompt },
        repos: [{ url, startingRef }],
        autoCreatePR,
        skipReviewerRequest: true,
        mode: planFirst ? "plan" : "agent",
        name: agentName(task, ticketId),
        ...modelPayload(modelId),
      }),
    });

    if (!createRes.ok) {
      throw new Error(
        `create Cloud Agent failed: ${createRes.status} ${await createRes.text()}`,
      );
    }

    const created = (await createRes.json()) as CreateAgentResponse;
    if (ticketId) {
      await recordCloudAgentStart({
        ticketId,
        agentId: created.agent.id,
        reason: "start",
      });
    }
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
      // Plan never needs a PR; heavy implement finishes Matt before open PR.
      needPr: !planFirst && autoCreatePR,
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
        buildPrompt({ task, phase: "implement", verifyBand }),
        "",
        "## After planning",
        autoCreatePR
          ? "Implement the plan you just drafted. Open exactly one PR when done."
          : "Implement the plan you just drafted. Finish Matt Spec+Standards before opening a PR.",
      ].join("\n");

      const implemented = await followUpRun({
        agentId: created.agent.id,
        promptText: implementPrompt,
        modelId,
        needPr: autoCreatePR,
      });
      runId = implemented.runId;
      final = implemented;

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

    ({ final, runId } = await openPullRequestAfterHeavyMatt({
      verifyBand,
      agentId: created.agent.id,
      repoUrl: url,
      task,
      modelId,
      final,
      runId,
    }));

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
    ticketId,
  }) {
    const url = normalizeRepoUrl(repoUrl);
    const promptText = [
      "Follow-up on the existing PR/branch.",
      "Push commits to this branch; do not open a second PR.",
      comment,
      "",
      `If you still need a human decision, end with ${ASK_HUMAN_MARK} and one clear question.`,
    ].join("\n");

    const continueAgentId = await resolveFollowUpAgentId({ agentId, ticketId });
    if (continueAgentId && continueAgentId !== agentId?.trim()) {
      log.info("coder", "Resolved existing Cloud Agent for follow-up", {
        ticketId: ticketId ?? null,
        agentId: continueAgentId,
      });
    }
    if (continueAgentId) {
      await ensureCloudAgentUnarchived(continueAgentId);
    }
    const effectiveAgentId = continueAgentId;

    log.info("coder", "Asking the cloud coder to follow up", {
      repoUrl: url,
      branch,
      prUrl: prUrl ?? null,
      mode: mode ?? "agent",
      modelId: modelId?.trim() || "(cursor-default)",
      comment: comment.slice(0, 100),
      continuingAgent: Boolean(effectiveAgentId),
    });

    if (effectiveAgentId) {
      const followRes = await cursorFetch(`/agents/${effectiveAgentId}/runs`, {
        method: "POST",
        body: JSON.stringify({
          prompt: { text: promptText },
          ...(mode ? { mode } : {}),
          ...modelPayload(modelId),
        }),
      });
      if (!followRes.ok) {
        const errText = await followRes.text();
        // Archived agents cannot take another run. Unarchive and stay on the same agent.
        if (
          followRes.status === 409 &&
          /agent_archived|archived/i.test(errText)
        ) {
          try {
            await unarchiveCloudAgent({ agentId: effectiveAgentId });
            const retry = await cursorFetch(`/agents/${effectiveAgentId}/runs`, {
              method: "POST",
              body: JSON.stringify({
                prompt: { text: promptText },
                ...(mode ? { mode } : {}),
                ...modelPayload(modelId),
              }),
            });
            if (retry.ok) {
              log.info("coder", "Unarchived the agent and continued on it", {
                agentId: effectiveAgentId,
              });
              const created = (await retry.json()) as { run: { id: string } };
              const waited = await waitForRun({
                agentId: effectiveAgentId,
                runId: created.run.id,
                needPr: false,
              });
              return {
                pushed: true as const,
                ...(waited.needsHuman ? { needsHuman: waited.needsHuman } : {}),
                ...(waited.prUrl ? { prUrl: waited.prUrl } : {}),
                ...(waited.branch ? { branch: waited.branch } : {}),
              };
            }
            const retryText = await retry.text();
            if (
              !(retry.status === 409 && /agent_archived|archived/i.test(retryText))
            ) {
              throw new Error(
                `Cloud Agent follow-up failed: ${retry.status} ${retryText}`,
              );
            }
          } catch (error) {
            if (
              error instanceof Error &&
              error.message.startsWith("Cloud Agent follow-up failed")
            ) {
              throw error;
            }
            log.warn("coder", "Could not unarchive the agent", {
              agentId: effectiveAgentId,
              error: error instanceof Error ? error.message : String(error),
            });
          }
          log.warn("coder", "Agent archived — refusing a duplicate follow-up agent", {
            agentId: effectiveAgentId,
            branch,
            ticketId: ticketId ?? null,
          });
          throw new Error(
            `Cloud Agent follow-up failed: ${effectiveAgentId} is archived and could not be unarchived. Reuse that agent (unarchive in Cursor) or waive the ticket cap — do not start a duplicate.`,
          );
        }
        throw new Error(
          `Cloud Agent follow-up failed: ${followRes.status} ${errText}`,
        );
      }
      const created = (await followRes.json()) as { run: { id: string } };
      log.info("coder", "Follow-up started on the same agent", {
        agentId: effectiveAgentId,
        runId: created.run.id,
      });
      const waited = await waitForRun({
        agentId: effectiveAgentId,
        runId: created.run.id,
        needPr: false,
      });
      return {
        pushed: true as const,
        ...(waited.needsHuman ? { needsHuman: waited.needsHuman } : {}),
        ...(waited.prUrl ? { prUrl: waited.prUrl } : {}),
        ...(waited.branch ? { branch: waited.branch } : {}),
      };
    }

    if (ticketId) {
      const jobs = await loadWorkspaceJobRecords();
      const existing = await resolveExistingCloudAgentForTicket(
        ticketId,
        jobs,
        agentId,
      );
      if (existing) {
        log.info("coder", "Routing follow-up to existing agent instead of creating", {
          ticketId,
          agentId: existing,
        });
        return cloudAgentCoder.followUp({
          repoUrl,
          branch,
          comment,
          agentId: existing,
          ...(prUrl ? { prUrl } : {}),
          ...(modelId ? { modelId } : {}),
          ...(mode ? { mode } : {}),
          ticketId,
        });
      }
      if (taskRequestsFreshCloudAgent(comment)) {
        await waiveCloudAgentCap(ticketId);
      }
      await assertCanStartCloudAgent(ticketId);
    } else {
      log.warn("coder", "Fresh follow-up agent has no ticket — cap not enforced", {
        branch,
      });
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
        name: agentName(`follow-up ${branch}`, ticketId),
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
    if (ticketId) {
      await recordCloudAgentStart({
        ticketId,
        agentId: created.agent.id,
        reason: "fresh_follow_up",
      });
    }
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
      ...(waited.prUrl ? { prUrl: waited.prUrl } : {}),
      ...(waited.branch ? { branch: waited.branch } : {}),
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
