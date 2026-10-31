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
import { notifier as consoleNotifier } from "./notifier.ts";
import { createWebhookNotifier } from "./webhookNotifier.ts";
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
 * - TRACKER_REPO=owner/name → GitHub Issues (Jira/Linear = later TrackerPort adapters)
 * - Design: stub only — Figma context via coder MCP (no REST)
 * - Coder: resolveCoder() / CURSOR_API_KEY → Cloud Agents (not chosen here)
 * - NOTIFY_WEBHOOK_URL → HTTP webhook NotifierPort
 * - AI_GATEWAY_API_KEY → real TypeSafe Jev; else rules stand-in
 * - CI defaults to GitHub Checks; set CI_MODE=permissive to skip
 * - JEV_MODE=rules forces the stand-in even if a gateway key is set
 */
export function loadPlugs(): Plugs {
  const design: DesignPort = stubDesign;

  const ci: CiPort =
    process.env.CI_MODE === "permissive" ? permissiveCi : githubCi;

  const trackerRepo = process.env.TRACKER_REPO?.trim();
  const tracker: TrackerPort = trackerRepo
    ? createGitHubIssuesTracker({
        ownerRepo: trackerRepo,
        repoUrl:
          process.env.TRACKER_REPO_URL?.trim() ||
          `https://github.com/${trackerRepo.replace(/\.git$/, "")}.git`,
        label: process.env.TRACKER_LABEL?.trim() ?? "agent",
      })
    : fakeTracker;

  const webhookUrl = process.env.NOTIFY_WEBHOOK_URL?.trim();
  const notifier: NotifierPort = webhookUrl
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
