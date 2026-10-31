/**
 * Adapter registry — bind each port to one concrete plug from active workspace + env.
 * Design context is MCP on the coder (Cloud Agents), not REST pre-fetch.
 */
import type { CiPort, DesignPort, NotifierPort, TrackerPort } from "./ports.ts";
import { githubCi } from "./githubCi.ts";
import { permissiveCi } from "./ci.ts";
import { stubDesign } from "./design.ts";
import { tracker as fakeTracker } from "./tracker.ts";
import {
  canUseGithubTracker,
  codingRepoFromTicketText,
  createGitHubIssuesTracker,
  createGitHubLabeledIssuesTracker,
  parseOwnerRepo,
} from "./githubTracker.ts";
import { createJiraTracker } from "./jiraTracker.ts";
import { notifier as consoleNotifier } from "./notifier.ts";
import { createWebhookNotifier } from "./webhookNotifier.ts";
import { createSlackNotifier } from "./slackNotifier.ts";
import { createRulesJev, type JevPort } from "./jev.ts";
import { createJevAi } from "./jevAi.ts";
import { getEffectiveSettings } from "./workspace.ts";

export type Plugs = {
  tracker: TrackerPort;
  design: DesignPort;
  ci: CiPort;
  notifier: NotifierPort;
  jev: JevPort;
};

export type PlugsSummary = {
  tickets: string;
  ticketIntake: string;
  coder: string;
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
 * - Design: stub only — Figma context via coder MCP (no REST)
 * - Coder: resolveCoder() / cursorApiKey → Cloud Agents (not chosen here)
 * - Notifier / Jev / webhook secret from workspace || env
 */
export async function loadPlugs(): Promise<Plugs> {
  const settings = await getEffectiveSettings();
  const design: DesignPort = stubDesign;

  const ci: CiPort =
    process.env.CI_MODE === "permissive" ? permissiveCi : githubCi;

  const label = settings.trackerLabel || "agent";
  const codingRepo = settings.codingRepoUrl.trim();

  let tracker: TrackerPort = fakeTracker;
  if (settings.tracker === "jira") {
    if (settings.jiraBaseUrl && settings.jiraEmail && settings.jiraApiToken) {
      tracker = createJiraTracker({
        baseUrl: settings.jiraBaseUrl,
        email: settings.jiraEmail,
        apiToken: settings.jiraApiToken,
        jql: settings.jiraJql,
        resolveRepoUrl: (body) =>
          codingRepoFromTicketText(body) || codingRepo || undefined,
      });
    }
  } else if (settings.tracker === "github") {
    if (canUseGithubTracker() && codingRepo) {
      const { owner, repo } = parseOwnerRepo(codingRepo);
      tracker = createGitHubIssuesTracker({
        ownerRepo: `${owner}/${repo}`,
        label,
      });
    } else if (canUseGithubTracker()) {
      // No coding repo set yet — fall back to labeled search (legacy/dev).
      tracker = createGitHubLabeledIssuesTracker({ label });
    }
  }
  // tracker === "none" → fake

  const notifier: NotifierPort =
    settings.notifier === "slack" && settings.slackWebhookUrl
      ? createSlackNotifier({ webhookUrl: settings.slackWebhookUrl })
      : settings.notifier === "webhook" && settings.notifyWebhookUrl
        ? createWebhookNotifier({ url: settings.notifyWebhookUrl })
        : settings.slackWebhookUrl
          ? createSlackNotifier({ webhookUrl: settings.slackWebhookUrl })
          : settings.notifyWebhookUrl
            ? createWebhookNotifier({ url: settings.notifyWebhookUrl })
            : consoleNotifier;

  const forceRules = settings.jevMode === "rules";
  const jev: JevPort =
    !forceRules && settings.jevApiKey
      ? createJevAi({ apiKey: settings.jevApiKey })
      : createRulesJev();

  return {
    tracker,
    design,
    ci,
    notifier,
    jev,
  };
}

export async function describePlugs(): Promise<PlugsSummary> {
  const settings = await getEffectiveSettings();
  let tickets = "fake";
  if (settings.tracker === "jira" && settings.jiraBaseUrl) {
    tickets = `jira:${settings.jiraBaseUrl.replace(/^https?:\/\//, "")}`;
  } else if (settings.tracker === "github" && settings.codingRepoUrl) {
    try {
      const { owner, repo } = parseOwnerRepo(settings.codingRepoUrl);
      tickets = `github:${owner}/${repo}`;
    } catch {
      tickets = "github:invalid-repo";
    }
  } else if (settings.tracker === "github" && canUseGithubTracker()) {
    tickets = "github:label-search";
  } else if (settings.tracker === "none") {
    tickets = "none";
  }

  const coder = settings.cursorApiKey
    ? "cursor-cloud-agents"
    : "missing-CURSOR_API_KEY";

  const alerts =
    settings.notifier === "slack" && settings.slackWebhookUrl
      ? "slack"
      : settings.notifier === "webhook" && settings.notifyWebhookUrl
        ? "webhook"
        : settings.slackWebhookUrl
          ? "slack"
          : settings.notifyWebhookUrl
            ? "webhook"
            : "console";

  const judgment =
    settings.jevMode === "rules"
      ? "rules"
      : settings.jevApiKey
        ? "ai"
        : "rules";

  const ticketIntake = settings.githubWebhookSecret
    ? "github-webhooks (+ 15m poll backup)"
    : "polling every 15m";

  return {
    tickets,
    ticketIntake,
    coder,
    alerts,
    judgment,
    checks: process.env.CI_MODE === "permissive" ? "permissive" : "github-checks",
    codingRepoUrl: settings.codingRepoUrl,
    workspace: settings.workspace.name,
    runState: settings.runState,
  };
}
