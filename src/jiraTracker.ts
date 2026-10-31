/**
 * TrackerPort backed by Jira Cloud (REST).
 * Maps issues → Ticket. Coding repo comes from the issue description
 * (`repoUrl:` / `repo:`) or optional JIRA_DEFAULT_REPO_URL — never TRACKER_REPO*.
 */
import type { Ticket, TrackerPort } from "./ports.ts";
import { parseDesignRefs } from "./githubTracker.ts";

type JiraIssue = {
  key: string;
  fields?: {
    summary?: string;
    description?: unknown;
  };
};

function basicAuth({ email, apiToken }: { email: string; apiToken: string }) {
  return `Basic ${Buffer.from(`${email}:${apiToken}`).toString("base64")}`;
}

/** Flatten Jira ADF / string description into plain text. */
export function jiraDescriptionToText(description: unknown): string {
  if (description == null) return "";
  if (typeof description === "string") return description;
  const chunks: string[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const n = node as { type?: string; text?: string; content?: unknown[] };
    if (typeof n.text === "string") chunks.push(n.text);
    if (Array.isArray(n.content)) n.content.forEach(walk);
  };
  walk(description);
  return chunks.join("").trim();
}

export function jiraIssueToTicket({
  issue,
  repoUrl,
}: {
  issue: JiraIssue;
  repoUrl: string;
}): Ticket {
  const summary = issue.fields?.summary?.trim() || issue.key;
  const bodyText = jiraDescriptionToText(issue.fields?.description);
  const body = bodyText || summary;
  return {
    id: issue.key,
    title: summary,
    body,
    repoUrl,
    url: undefined,
    ...parseDesignRefs(body),
  };
}

/**
 * List open issues matching JQL (default: assignee = currentUser AND statusCategory != Done).
 */
export function createJiraTracker({
  baseUrl,
  email,
  apiToken,
  jql,
  resolveRepoUrl,
  fetchImpl = fetch,
}: {
  baseUrl: string;
  email: string;
  apiToken: string;
  jql: string;
  /** Return coding git URL for this issue body, or undefined to skip. */
  resolveRepoUrl: (body: string) => string | undefined;
  fetchImpl?: typeof fetch;
}): TrackerPort {
  const root = baseUrl.replace(/\/$/, "");

  return {
    async listAssigned() {
      const res = await fetchImpl(`${root}/rest/api/3/search/jql`, {
        method: "POST",
        headers: {
          Authorization: basicAuth({ email, apiToken }),
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          jql,
          maxResults: 50,
          fields: ["summary", "description"],
        }),
      });

      if (!res.ok) {
        throw new Error(`Jira search ${res.status}: ${await res.text()}`);
      }

      const data = (await res.json()) as { issues?: JiraIssue[] };
      const browse = `${root}/browse`;
      const tickets: Ticket[] = [];
      for (const issue of data.issues ?? []) {
        const summary = issue.fields?.summary?.trim() || issue.key;
        const bodyText = jiraDescriptionToText(issue.fields?.description);
        const body = bodyText || summary;
        const repoUrl = resolveRepoUrl(body);
        if (!repoUrl) continue;
        const ticket = jiraIssueToTicket({ issue, repoUrl });
        tickets.push({
          ...ticket,
          url: `${browse}/${issue.key}`,
        });
      }
      return tickets;
    },
  };
}

export function canUseJiraTracker(): boolean {
  return Boolean(
    process.env.JIRA_BASE_URL?.trim() &&
      process.env.JIRA_EMAIL?.trim() &&
      process.env.JIRA_API_TOKEN?.trim(),
  );
}
