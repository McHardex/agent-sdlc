/**
 * Improvement proposals and the verdict on each. A rejected idea stays
 * rejected until new evidence arrives (a new proposal id).
 */
import path from "node:path";
import { readJsonFileOrNull, writeJsonAtomic } from "./jsonFile.ts";
import { getActive, workspaceDir } from "./workspace.ts";

export type ProposalStatus = "open" | "agreed" | "rejected" | "built";

export type Proposal = {
  id: string;
  at: string;
  title: string;
  evidence: string;
  status: ProposalStatus;
  verdictNote?: string;
  verdictAt?: string;
  /** Set when Implement opened a GitHub issue for the factory to pick up. */
  issueUrl?: string;
};

async function file(): Promise<string> {
  const { workspaceId } = await getActive();
  return path.join(workspaceDir(workspaceId), "proposals.json");
}

export async function listProposals(): Promise<Proposal[]> {
  const data = await readJsonFileOrNull<{ proposals?: Proposal[] }>(await file());
  return Array.isArray(data?.proposals) ? data!.proposals : [];
}

export async function addProposal(input: {
  id: string;
  title: string;
  evidence: string;
}): Promise<Proposal> {
  const proposals = await listProposals();
  const existing = proposals.find((p) => p.id === input.id);
  if (existing) return existing;
  const proposal: Proposal = {
    id: input.id,
    at: new Date().toISOString(),
    title: input.title,
    evidence: input.evidence,
    status: "open",
  };
  proposals.push(proposal);
  await writeJsonAtomic(await file(), { proposals });
  return proposal;
}

export async function recordProposalVerdict(input: {
  id: string;
  status: Exclude<ProposalStatus, "open">;
  note?: string;
  issueUrl?: string;
}): Promise<Proposal | undefined> {
  const proposals = await listProposals();
  const proposal = proposals.find((p) => p.id === input.id);
  if (!proposal) return undefined;
  proposal.status = input.status;
  proposal.verdictAt = new Date().toISOString();
  if (input.note) proposal.verdictNote = input.note;
  if (input.issueUrl) proposal.issueUrl = input.issueUrl;
  await writeJsonAtomic(await file(), { proposals });
  return proposal;
}
