/**
 * Adapter registry — bind each port to one concrete plug from active workspace + env.
 * External tools (Figma, etc.) are coder MCPs — not control-plane ports.
 */
import type { CiPort, NotifierPort, TrackerPort } from "./ports.ts";
import { githubCi } from "./githubCi.ts";
import { createJudgingCi, permissiveCi } from "./ci.ts";
import {
  describeTrackerBinding,
  resolveTrackerPort,
} from "./resolveTracker.ts";
import type { JudgePort } from "./judge.ts";
import { canUseTypeSafeJudge, createTypeSafeJudge } from "./typeSafeJudge.ts";
import { notifierConfigured } from "./notifierSettings.ts";
import { resolveNotifier } from "./resolveNotifier.ts";
import { getEffectiveSettings } from "./workspace.ts";

export type Plugs = {
  tracker: TrackerPort;
  ci: CiPort;
  notifier: NotifierPort;
  judge: JudgePort;
};

export type PlugsSummary = {
  tickets: string;
  ticketIntake: string;
  /** Cloud Agent Coder — hosted Cursor Cloud Agent that opens the PR. */
  cloudAgentCoder: string;
  alerts: string;
  judgment: string;
  checks: string;
  codingRepoUrl: string;
  workspace: string;
  runState: string;
};

/**
 * Resolve plugs from active workspace overrides on top of env defaults.
 * - Workspace tracker github → single codingRepoUrl issues list
 * - Workspace tracker jira → Jira TrackerPort (repo from issue text or workspace codingRepoUrl)
 * - Design/docs tools: coder MCPs only (URLs may appear in ticket text)
 * - Cloud Agent Coder: resolveCloudAgentCoder() / cloudAgentCoderApiKey → Cloud Agents (not chosen here)
 * - Judge: decision PA (classify / notify / PR watch / ambiguous CI) → routes Cloud Agent Coder
 * - Notifier / webhook secret from workspace || env
 */
export async function loadPlugs(): Promise<Plugs> {
  const settings = await getEffectiveSettings();

  const tracker = resolveTrackerPort({
    kind: settings.tracker,
    label: settings.trackerLabel || "agent",
    codingRepoUrl: settings.codingRepoUrl,
    apiToken: settings.trackerSettings.apiToken,
    jiraBaseUrl: settings.jiraBaseUrl,
    jiraEmail: settings.jiraEmail,
    jiraJql: settings.jiraJql,
  });

  // One NotifierPort from NotifierSettings (kind + credentials).
  const notifier: NotifierPort = resolveNotifier(settings.notifierSettings);

  if (!canUseTypeSafeJudge(settings.judgeApiKey)) {
    throw new Error(
      "JUDGE_API_KEY is required (TypeSafe console) — set env or workspace override; no rules fallback",
    );
  }
  const judge: JudgePort = createTypeSafeJudge({ apiKey: settings.judgeApiKey });

  const rawCi: CiPort =
    settings.ciMode === "permissive" ? permissiveCi : githubCi;
  const ci: CiPort = createJudgingCi({ ci: rawCi, judge });

  return {
    tracker,
    ci,
    notifier,
    judge,
  };
}

export async function describePlugs(): Promise<PlugsSummary> {
  const settings = await getEffectiveSettings();
  const tickets = describeTrackerBinding({
    kind: settings.tracker,
    label: settings.trackerLabel || "agent",
    codingRepoUrl: settings.codingRepoUrl,
    apiToken: settings.trackerSettings.apiToken,
    jiraBaseUrl: settings.jiraBaseUrl,
    jiraEmail: settings.jiraEmail,
    jiraJql: settings.jiraJql,
  });

  const cloudAgentCoder = settings.cloudAgentCoderApiKey
    ? "cursor-cloud-agents"
    : "missing-CLOUD_AGENT_CODER_API_KEY";

  const ns = settings.notifierSettings;
  let alerts: string = ns.kind;
  if (ns.kind !== "console" && !notifierConfigured(ns)) {
    alerts = `${ns.kind} (not configured → console)`;
  }

  const judgment = settings.judgeApiKey
    ? "typesafe-judge"
    : "missing-JUDGE_API_KEY";

  const ticketIntake = settings.ticketIntakeWebhookSecret
    ? "github-webhooks (+ 15m poll backup)"
    : "polling every 15m";

  return {
    tickets,
    ticketIntake,
    cloudAgentCoder,
    alerts,
    judgment,
    checks:
      settings.ciMode === "permissive" ? "permissive" : "github-checks+judge",
    codingRepoUrl: settings.codingRepoUrl,
    workspace: settings.workspace.name,
    runState: settings.runState,
  };
}
