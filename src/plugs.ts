/**
 * Adapter registry — bind each port to one concrete plug at process start.
 * Design context is MCP on the coder (Cloud Agents), not REST pre-fetch.
 */
import type { CiPort, DesignPort, NotifierPort, TrackerPort } from "./ports.ts";
import { githubCi } from "./githubCi.ts";
import { permissiveCi } from "./ci.ts";
import { stubDesign } from "./design.ts";
import { tracker as fakeTracker } from "./tracker.ts";
import { createGitHubIssuesTracker } from "./githubTracker.ts";
import {
  canUseJiraTracker,
  createJiraTracker,
} from "./jiraTracker.ts";
import { notifier as consoleNotifier } from "./notifier.ts";
import { createWebhookNotifier } from "./webhookNotifier.ts";
import { createSlackNotifier } from "./slackNotifier.ts";
import { createRulesJev, type JevPort } from "./jev.ts";
import { canUseJevAi, createJevAi } from "./jevAi.ts";

export type Plugs = {
  tracker: TrackerPort;
  design: DesignPort;
  ci: CiPort;
  notifier: NotifierPort;
  jev: JevPort;
};

/**
 * Resolve plugs from env.
 * - JIRA_BASE_URL + JIRA_EMAIL + JIRA_API_TOKEN → Jira TrackerPort
 * - else TRACKER_REPO=owner/name → GitHub Issues
 * - Design: stub only — Figma context via coder MCP (no REST)
 * - Coder: resolveCoder() / CURSOR_API_KEY → Cloud Agents (not chosen here)
 * - SLACK_WEBHOOK_URL → Slack incoming webhook NotifierPort
 * - else NOTIFY_WEBHOOK_URL → generic HTTP webhook NotifierPort
 * - GITHUB_WEBHOOK_SECRET → GitHub webhooks for tickets/reviews (cron poll off)
 * - AI_GATEWAY_API_KEY → real TypeSafe Jev; else rules stand-in
 * - CI defaults to GitHub Checks; set CI_MODE=permissive to skip
 * - JEV_MODE=rules forces the stand-in even if a gateway key is set
 */
export function loadPlugs(): Plugs {
  const design: DesignPort = stubDesign;

  const ci: CiPort =
    process.env.CI_MODE === "permissive" ? permissiveCi : githubCi;

  const trackerRepo = process.env.TRACKER_REPO?.trim();
  const defaultRepoUrl =
    process.env.TRACKER_REPO_URL?.trim() ||
    process.env.JIRA_DEFAULT_REPO_URL?.trim() ||
    (trackerRepo
      ? `https://github.com/${trackerRepo.replace(/\.git$/, "")}.git`
      : "");

  let tracker: TrackerPort = fakeTracker;
  if (canUseJiraTracker()) {
    const baseUrl = process.env.JIRA_BASE_URL!.trim();
    const email = process.env.JIRA_EMAIL!.trim();
    const apiToken = process.env.JIRA_API_TOKEN!.trim();
    if (!defaultRepoUrl) {
      throw new Error(
        "Jira tracker needs TRACKER_REPO_URL or JIRA_DEFAULT_REPO_URL (coding repo)",
      );
    }
    tracker = createJiraTracker({
      baseUrl,
      email,
      apiToken,
      jql:
        process.env.JIRA_JQL?.trim() ||
        "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC",
      repoUrl: defaultRepoUrl,
    });
  } else if (trackerRepo) {
    tracker = createGitHubIssuesTracker({
      ownerRepo: trackerRepo,
      repoUrl:
        process.env.TRACKER_REPO_URL?.trim() ||
        `https://github.com/${trackerRepo.replace(/\.git$/, "")}.git`,
      label: process.env.TRACKER_LABEL?.trim() ?? "agent",
    });
  }

  const slackUrl = process.env.SLACK_WEBHOOK_URL?.trim();
  const webhookUrl = process.env.NOTIFY_WEBHOOK_URL?.trim();
  const notifier: NotifierPort = slackUrl
    ? createSlackNotifier({ webhookUrl: slackUrl })
    : webhookUrl
      ? createWebhookNotifier({ url: webhookUrl })
      : consoleNotifier;

  const forceRules = process.env.JEV_MODE === "rules";
  const jev: JevPort =
    !forceRules && canUseJevAi() ? createJevAi() : createRulesJev();

  return {
    tracker,
    design,
    ci,
    notifier,
    jev,
  };
}
