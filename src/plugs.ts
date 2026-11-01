/**
 * Adapter registry — bind each port to one concrete plug from active workspace + env.
 * External tools (Figma, etc.) are coder MCPs — not control-plane ports.
 */
import type { CiPort, NotifierPort, TrackerPort } from "./ports.ts";
import { githubCi } from "./githubCi.ts";
import { createJudgingCi, permissiveCi } from "./ci.ts";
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
import { createTelegramNotifier } from "./telegramNotifier.ts";
import type { JevPort } from "./jev.ts";
import { canUseJevAi, createJevAi } from "./jevAi.ts";
import { getEffectiveSettings } from "./workspace.ts";

export type Plugs = {
  tracker: TrackerPort;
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
 * - Design/docs tools: coder MCPs only (URLs may appear in ticket text)
 * - Coder: resolveCoder() / cursorApiKey → Cloud Agents (not chosen here)
 * - Jev: decision PA (classify / notify / PR watch / ambiguous CI) → routes coder
 * - Notifier / webhook secret from workspace || env
 */
export async function loadPlugs(): Promise<Plugs> {
  const settings = await getEffectiveSettings();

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

  // Honor the profile's "Send alerts to" choice only — no silent channel switch.
  let notifier: NotifierPort = consoleNotifier;
  if (settings.notifier === "telegram") {
    if (settings.telegramBotToken && settings.telegramChatId) {
      notifier = createTelegramNotifier({
        botToken: settings.telegramBotToken,
        chatId: settings.telegramChatId,
      });
    }
  } else if (settings.notifier === "slack") {
    if (settings.slackWebhookUrl) {
      notifier = createSlackNotifier({ webhookUrl: settings.slackWebhookUrl });
    }
  } else if (settings.notifier === "webhook") {
    if (settings.notifyWebhookUrl) {
      notifier = createWebhookNotifier({ url: settings.notifyWebhookUrl });
    }
  }

  if (!canUseJevAi(settings.jevApiKey)) {
    throw new Error(
      "JEV_API_KEY is required (TypeSafe console) — set env or workspace override; no rules fallback",
    );
  }
  const jev: JevPort = createJevAi({ apiKey: settings.jevApiKey });

  const rawCi: CiPort =
    settings.ciMode === "permissive" ? permissiveCi : githubCi;
  const ci: CiPort = createJudgingCi({ ci: rawCi, jev });

  return {
    tracker,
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

  let alerts = "console";
  if (settings.notifier === "telegram") {
    alerts =
      settings.telegramBotToken && settings.telegramChatId
        ? "telegram"
        : "telegram (not configured)";
  } else if (settings.notifier === "slack") {
    alerts = settings.slackWebhookUrl ? "slack" : "slack (not configured)";
  } else if (settings.notifier === "webhook") {
    alerts = settings.notifyWebhookUrl ? "webhook" : "webhook (not configured)";
  }

  const judgment = settings.jevApiKey ? "typesafe-jev" : "missing-JEV_API_KEY";

  const ticketIntake = settings.githubWebhookSecret
    ? "github-webhooks (+ 15m poll backup)"
    : "polling every 15m";

  return {
    tickets,
    ticketIntake,
    coder,
    alerts,
    judgment,
    checks:
      settings.ciMode === "permissive" ? "permissive" : "github-checks+jev",
    codingRepoUrl: settings.codingRepoUrl,
    workspace: settings.workspace.name,
    runState: settings.runState,
  };
}
