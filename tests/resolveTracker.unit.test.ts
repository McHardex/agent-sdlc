import { afterEach, describe, expect, it, vi } from "vitest";
import * as githubTracker from "../src/githubTracker.ts";
import {
  describeTrackerBinding,
  resolveTrackerPort,
} from "../src/resolveTracker.ts";

const baseGithub = {
  kind: "github" as const,
  label: "agent",
  codingRepoUrl: "",
  apiToken: "",
  jiraBaseUrl: "",
  jiraEmail: "",
  jiraJql: "",
};

describe("resolveTrackerPort", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("throws when github tracker is configured without GITHUB_TOKEN / gh auth", () => {
    vi.spyOn(githubTracker, "canUseGithubTracker").mockReturnValue(false);
    expect(() => resolveTrackerPort(baseGithub)).toThrow(/GITHUB_TOKEN|gh auth/);
    expect(describeTrackerBinding(baseGithub)).toMatch(/GITHUB_TOKEN|gh auth/);
  });

  it("binds labeled issues for the selected repo allowlist", () => {
    const createSpy = vi
      .spyOn(githubTracker, "createGitHubLabeledIssuesTracker")
      .mockReturnValue({
        async listAssigned() {
          return [];
        },
      });
    vi.spyOn(githubTracker, "canUseGithubTracker").mockReturnValue(true);

    resolveTrackerPort({
      ...baseGithub,
      codingRepoUrl: "",
      githubTrackerRepos: ["acme/widget", "other/app"],
      apiToken: "should-not-be-passed-to-github-adapter",
    });

    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        label: "agent",
        repos: ["acme/widget", "other/app"],
      }),
    );
    expect(createSpy.mock.calls[0]?.[0]).not.toHaveProperty(
      "token",
      "should-not-be-passed-to-github-adapter",
    );
    expect(
      describeTrackerBinding({
        ...baseGithub,
        githubTrackerRepos: ["acme/widget", "other/app"],
      }),
    ).toMatch(/Watching 2 repos for the “agent” label/);
  });

  it("describes github with no repos selected", () => {
    vi.spyOn(githubTracker, "canUseGithubTracker").mockReturnValue(true);
    expect(describeTrackerBinding(baseGithub)).toMatch(
      /choose repos.*“agent” label/i,
    );
  });

  it("still creates Jira tracker from workspace token (unchanged path)", () => {
    const port = resolveTrackerPort({
      kind: "jira",
      label: "agent",
      codingRepoUrl: "",
      apiToken: "jira-token",
      jiraBaseUrl: "https://example.atlassian.net",
      jiraEmail: "a@b.co",
      jiraJql: "assignee = currentUser()",
    });
    expect(port).toBeTruthy();
    expect(
      describeTrackerBinding({
        kind: "jira",
        label: "agent",
        codingRepoUrl: "",
        apiToken: "jira-token",
        jiraBaseUrl: "https://example.atlassian.net",
        jiraEmail: "a@b.co",
        jiraJql: "",
      }),
    ).toBe("Jira at example.atlassian.net");
  });
});

describe("canUseGithubTracker", () => {
  const prev = process.env.GITHUB_TOKEN;

  afterEach(() => {
    if (prev === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = prev;
  });

  it("accepts GITHUB_TOKEN from env", () => {
    process.env.GITHUB_TOKEN = "ghp_from_env";
    expect(githubTracker.canUseGithubTracker()).toBe(true);
  });
});
