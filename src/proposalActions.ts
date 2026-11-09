/**
 * Usage-page decisions. Dismiss keeps the idea from returning without new
 * evidence. Implement marks it agreed and opens a labeled GitHub issue so
 * ticket intake can build it.
 */
import { githubApiRest } from "./githubApi.ts";
import { runtimeEnv } from "./workspacePaths.ts";
import {
  listProposals,
  recordProposalVerdict,
  type Proposal,
} from "./proposals.ts";
import { getEffectiveSettings } from "./workspace.ts";

export type ProposalDecision = {
  proposal: Proposal;
  issueUrl?: string;
  issueError?: string;
};

function ownerRepo(repoUrl: string): { owner: string; repo: string } | null {
  const match = repoUrl.match(/github\.com[/:]([^/\s]+)\/([^/\s.]+)/i);
  if (!match) return null;
  return { owner: match[1]!, repo: match[2]!.replace(/\.git$/, "") };
}

async function openImprovementIssue(
  proposal: Proposal,
): Promise<{ issueUrl?: string; issueError?: string }> {
  const settings = await getEffectiveSettings();
  const parsed = ownerRepo(settings.codingRepoUrl);
  if (!parsed) {
    return { issueError: "No coding repo is set, so no issue was opened." };
  }
  const label = settings.trackerLabel || "agent";
  const body = {
    title: proposal.title.slice(0, 240),
    body: [
      `Agreed from the Improvements tab on ${runtimeEnv()} data. The factory should build this.`,
      "The proposal file stays in that environment.",
      "",
      proposal.evidence,
    ].join("\n"),
    labels: [label, "self-improve"],
  };
  let result = await githubApiRest({
    method: "POST",
    path: `/repos/${parsed.owner}/${parsed.repo}/issues`,
    body,
  });
  if (!result.ok && result.status === 422) {
    result = await githubApiRest({
      method: "POST",
      path: `/repos/${parsed.owner}/${parsed.repo}/issues`,
      body: { title: body.title, body: body.body },
    });
  }
  if (!result.ok) {
    return {
      issueError: `GitHub did not open the issue (${result.status}). The proposal stays open.`,
    };
  }
  const url = (result.json as { html_url?: string } | null)?.html_url;
  return url ? { issueUrl: url } : { issueError: "GitHub returned no issue URL." };
}

export async function decideProposal(input: {
  id: string;
  action: "implement" | "dismiss";
}): Promise<ProposalDecision | undefined> {
  if (input.action === "dismiss") {
    const proposal = await recordProposalVerdict({
      id: input.id,
      status: "rejected",
      note: "Dismissed from Improvements",
    });
    return proposal ? { proposal } : undefined;
  }
  const current = (await listProposals()).find((p) => p.id === input.id);
  if (!current) return undefined;
  if (current.status === "agreed" || current.status === "built") {
    return {
      proposal: current,
      ...(current.issueUrl ? { issueUrl: current.issueUrl } : {}),
    };
  }
  const issue = await openImprovementIssue(current);
  if (!issue.issueUrl) {
    return { proposal: current, ...(issue.issueError ? { issueError: issue.issueError } : {}) };
  }
  const proposal = await recordProposalVerdict({
    id: input.id,
    status: "agreed",
    note: issue.issueError ?? "Queued from Improvements",
    ...(issue.issueUrl ? { issueUrl: issue.issueUrl } : {}),
  });
  if (!proposal) return undefined;
  return {
    proposal,
    ...(issue.issueUrl ? { issueUrl: issue.issueUrl } : {}),
    ...(issue.issueError ? { issueError: issue.issueError } : {}),
  };
}
