/**
 * Bind TrackerPort from effective settings — fail loud when misconfigured.
 */
import type { TrackerPort } from "./ports.ts";
import { tracker as fakeTracker } from "./tracker.ts";
import {
  canUseGithubTracker,
  codingRepoFromTicketText,
  createGitHubLabeledIssuesTracker,
} from "./githubTracker.ts";
import { createJiraTracker } from "./jiraTracker.ts";
import type { TrackerKind } from "./trackerSettings.ts";

export type TrackerBindInput = {
  kind: TrackerKind;
  label: string;
  codingRepoUrl: string;
  /** GitHub Issues allowlist (`owner/repo`). Empty = no intake. */
  githubTrackerRepos?: string[];
  /**
   * Workspace trackerSettings.apiToken — Jira API token only.
   * GitHub Issues auth uses GITHUB_TOKEN env (or gh auth), not this field.
   */
  apiToken: string;
  jiraBaseUrl: string;
  jiraEmail: string;
  jiraJql: string;
};

export function describeTrackerBinding(input: TrackerBindInput): string {
  if (input.kind === "none") return "Not connected";
  if (input.kind === "jira") {
    if (
      input.jiraBaseUrl.trim() &&
      input.jiraEmail.trim() &&
      input.apiToken.trim()
    ) {
      return `Jira at ${input.jiraBaseUrl.replace(/^https?:\/\//, "")}`;
    }
    return "Jira — add site URL, email, and API token in Settings";
  }
  if (input.kind === "github") {
    if (!canUseGithubTracker()) {
      return "GitHub — set GITHUB_TOKEN in .env (or run gh auth login)";
    }
    const label = input.label || "agent";
    const n = (input.githubTrackerRepos ?? []).length;
    if (n === 0) {
      return `GitHub — choose repos in Settings to watch for the “${label}” label`;
    }
    return `Watching ${n} repo${n === 1 ? "" : "s"} for the “${label}” label`;
  }
  return "Demo mode";
}

export function resolveTrackerPort(input: TrackerBindInput): TrackerPort {
  if (input.kind === "none") {
    return fakeTracker;
  }

  if (input.kind === "jira") {
    if (
      input.jiraBaseUrl.trim() &&
      input.jiraEmail.trim() &&
      input.apiToken.trim()
    ) {
      const codingRepo = input.codingRepoUrl.trim();
      return createJiraTracker({
        baseUrl: input.jiraBaseUrl.trim(),
        email: input.jiraEmail.trim(),
        apiToken: input.apiToken.trim(),
        jql: input.jiraJql,
        resolveRepoUrl: (body) =>
          codingRepoFromTicketText(body) || codingRepo || undefined,
      });
    }
    throw new Error(
      "Tracker=jira but workspace is missing base URL, email, or API token — set them in Operator settings",
    );
  }

  if (input.kind === "github") {
    if (!canUseGithubTracker()) {
      throw new Error(
        "Tracker=github but GitHub auth is missing — set GITHUB_TOKEN in .env or run `gh auth login`",
      );
    }
    return createGitHubLabeledIssuesTracker({
      label: input.label || "agent",
      repos: input.githubTrackerRepos ?? [],
    });
  }

  return fakeTracker;
}
