/**
 * Agree, reject, or argue the one open improvement.
 * Agree opens the labeled issue. Reject keeps the id from returning.
 * Argue sends the evidence back and leaves the proposal open.
 */
import type { NotifierPort } from "./ports.ts";
import { decideProposal } from "./proposalActions.ts";
import { listProposals } from "./proposals.ts";

export type ProposalWord = "agree" | "reject" | "argue";

export function proposalWord(text: string): ProposalWord | null {
  const word = text.trim().toLowerCase();
  if (word === "agree" || word === "reject" || word === "argue") return word;
  return null;
}

export async function handleProposalReply(input: {
  text: string;
  notify: NotifierPort;
  decide?: typeof decideProposal;
}): Promise<{ handled: boolean }> {
  const word = proposalWord(input.text);
  if (!word) return { handled: false };
  const open = (await listProposals()).find((proposal) => proposal.status === "open");
  if (!open) return { handled: false };
  const decide = input.decide ?? decideProposal;

  if (word === "argue") {
    await input.notify.notify({
      title: "Improvement",
      body: [
        open.title,
        "",
        open.evidence,
        "",
        "That is the evidence. Reply agree or reject.",
      ].join("\n"),
    });
    return { handled: true };
  }

  const decision = await decide({
    id: open.id,
    action: word === "agree" ? "implement" : "dismiss",
  });
  const line = !decision
    ? "That proposal is no longer open."
    : word === "reject"
      ? "Dismissed. It will not come back without new evidence."
      : decision.issueUrl
        ? `Queued. ${decision.issueUrl}`
        : decision.issueError || "Agreed, but no issue was opened.";
  await input.notify.notify({ title: "Improvement", body: line });
  return { handled: true };
}
