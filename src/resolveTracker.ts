/**
 * Bind TrackerPort from effective settings — fail loud when misconfigured.
 */
import type { TrackerPort } from "./ports.ts";
import { tracker as fakeTracker } from "./tracker.ts";
import {
  canUseGithubTracker,
  codingRepoFromTicketText,
  createGitHubIssuesTracker,
  parseOwnerRepo,
} from "./githubTracker.ts";
import { createJiraTracker } from "./jiraTracker.ts";
import type { TrackerKind } from "./trackerSettings.ts";

export type TrackerBindInput = {
  kind: TrackerKind;
  label: string;
  codingRepoUrl: string;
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
  if (input.kind === "none") return "none";
  if (input.kind === "jira") {
    if (
      input.jiraBaseUrl.trim() &&
      input.jiraEmail.trim() &&
      input.apiToken.trim()
    ) {
      return `jira:${input.jiraBaseUrl.replace(/^https?:\/\//, "")}`;
    }
    return "jira (missing workspace base URL / email / API token)";
  }
  if (input.kind === "github") {
    if (!canUseGithubTracker()) {
      return "github (missing GITHUB_TOKEN or gh auth login)";
    }
    const codingRepo = input.codingRepoUrl.trim();
    if (codingRepo) {
      try {
        const { owner, repo } = parseOwnerRepo(codingRepo);
        return `github:${owner}/${repo}`;
      } catch {
        return "github:invalid-repo";
      }
    }
    return "github (missing workspace coding repo URL — set codingRepoUrl in Operator settings)";
  }
  return "fake";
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
    const codingRepo = input.codingRepoUrl.trim();
    const label = input.label || "agent";
    // Auth via GITHUB_TOKEN / gh inside the adapter (resolveGithubToken).
    if (codingRepo) {
      const { owner, repo } = parseOwnerRepo(codingRepo);
      return createGitHubIssuesTracker({
        ownerRepo: `${owner}/${repo}`,
        label,
      });
    }
    throw new Error(
      "Tracker=github but workspace codingRepoUrl is empty — set the single coding repo in Operator settings (no cross-repo label search)",
    );
  }

  return fakeTracker;
}
