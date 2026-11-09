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
 * - Workspace tracker github → multi-repo labeled issue search (GITHUB_TOKEN)
 * - Workspace tracker jira → Jira TrackerPort (repo from issue text when present)
 * - Design/docs tools: coder MCPs only (URLs may appear in ticket text)
 * - Cloud Agent Coder: resolveCloudAgentCoder() / cloudAgentCoderApiKey → Cloud Agents (not chosen here)
 * - Judge: decision PA (classify / notify / PR watch / ambiguous CI) → routes Cloud Agent Coder
 * - Notifier from workspace || env
 */
export async function loadPlugs(): Promise<Plugs> {
  const settings = await getEffectiveSettings();

  const tracker = resolveTrackerPort({
    kind: settings.tracker,
    label: settings.trackerLabel || "agent",
    codingRepoUrl: settings.codingRepoUrl,
    githubTrackerRepos: settings.githubTrackerRepos,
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
    githubTrackerRepos: settings.githubTrackerRepos,
    apiToken: settings.trackerSettings.apiToken,
    jiraBaseUrl: settings.jiraBaseUrl,
    jiraEmail: settings.jiraEmail,
    jiraJql: settings.jiraJql,
  });

  const cloudAgentCoder = settings.cloudAgentCoderApiKey
    ? "Cursor writes the code and opens the PR"
    : "Missing coding API key — add it in Settings";

  const ns = settings.notifierSettings;
  const alertNames: Record<string, string> = {
    console: "Only this computer’s terminal",
    telegram: "Telegram",
    slack: "Slack",
    webhook: "A webhook you configured",
  };
  let alerts: string = alertNames[ns.kind] ?? ns.kind;
  if (ns.kind !== "console" && !notifierConfigured(ns)) {
    alerts = `${alerts} (not set up yet — terminal for now)`;
  }

  const judgment = settings.judgeApiKey
    ? "An AI judge screens tickets and PR comments"
    : "Missing judge API key — add it in Settings";

  const n = (settings.githubTrackerRepos ?? []).length;
  const ticketIntake =
    settings.tracker === "github"
      ? n
        ? "Find new tickets anytime · auto-check every 4 hours · open PRs every 5 min"
        : "Choose repos in Settings first"
      : "Find new tickets anytime · auto-check every 4 hours · open PRs every 5 min";

  return {
    tickets,
    ticketIntake,
    cloudAgentCoder,
    alerts,
    judgment,
    checks:
      settings.ciMode === "permissive"
        ? "Don’t wait on CI — treat PRs as ready"
        : "Wait for GitHub checks (judge helps if unclear)",
    codingRepoUrl: settings.codingRepoUrl,
    workspace: settings.workspace.name,
    runState: settings.runState,
  };
}
