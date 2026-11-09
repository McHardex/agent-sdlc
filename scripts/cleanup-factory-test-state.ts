/**
 * One-shot: close stress GH issues (keep one), prune job memory to one ticket,
 * archive finished / excess Cloud Agents.
 */
import "dotenv/config";
import { memory } from "../src/memory.ts";
import { latestByTicketId } from "../src/jobState.ts";
import {
  archiveCloudAgent,
  listCloudAgents,
  pruneFinishedCloudAgents,
} from "../src/cloudAgentPrune.ts";
import { githubApiFetch } from "../src/githubApi.ts";
import { resolveGithubToken } from "../src/githubAuth.ts";
import { getEffectiveSettings } from "../src/workspace.ts";

const KEEP_ISSUE = Number(process.env.KEEP_TEST_ISSUE || "26");
const OWNER = "McHardex";
const REPO = "agent-sdlc";

async function closeOpenIssues() {
  const token = resolveGithubToken();
  const open: Array<{ number: number; title: string }> = [];
  for (let page = 1; page <= 10; page++) {
    const res = await githubApiFetch(
      `https://api.github.com/repos/${OWNER}/${REPO}/issues?state=open&per_page=100&page=${page}`,
      { token },
    );
    if (!res.ok) throw new Error(`list issues ${res.status}`);
    const batch = (await res.json()) as Array<{
      number: number;
      title: string;
      pull_request?: unknown;
    }>;
    if (!batch.length) break;
    for (const i of batch) {
      if (i.pull_request) continue;
      open.push({ number: i.number, title: i.title });
    }
    if (batch.length < 100) break;
  }
  console.log(`Open issues (non-PR): ${open.length}`);
  for (const issue of open) {
    if (issue.number === KEEP_ISSUE) {
      console.log(`KEEP #${issue.number} ${issue.title}`);
      continue;
    }
    const res = await githubApiFetch(
      `https://api.github.com/repos/${OWNER}/${REPO}/issues/${issue.number}`,
      {
        token,
        method: "PATCH",
        body: JSON.stringify({
          state: "closed",
          state_reason: "not_planned",
        }),
      },
    );
    console.log(
      res.ok
        ? `closed #${issue.number}`
        : `FAIL close #${issue.number} ${res.status}`,
    );
  }
}

async function pruneJobs() {
  const jobs = await memory.listJobs();
  const latest = [...latestByTicketId(jobs).values()];
  const keepId = `GH-${KEEP_ISSUE}`;
  const keep = latest.find((j) => j.ticketId === keepId);
  const kept = keep
    ? [
        {
          ...keep,
          eventId: `cleanup-keep-${keepId}-${Date.now()}`,
          status: "abandoned" as const,
          detail: `kept for desk testing after cleanup — was ${keep.status}`,
          createdAt: new Date().toISOString(),
        },
      ]
    : [
        {
          eventId: `cleanup-keep-${keepId}-${Date.now()}`,
          status: "abandoned" as const,
          detail: "placeholder test ticket after cleanup",
          createdAt: new Date().toISOString(),
          ticketId: keepId,
          repoUrl: "https://github.com/McHardex/agent-sdlc.git",
        },
      ];
  await memory.replaceJobs(kept);
  console.log(`Jobs: was ${jobs.length} rows / ${latest.length} tickets → kept ${keepId}`);
}

async function pruneAgents() {
  const settings = await getEffectiveSettings();
  const maxSeats = settings.maxCloudAgentSeats ?? 5;
  console.log(`Workspace maxCloudAgentSeats=${maxSeats} (factory concurrency)`);
  console.log(
    "Cursor plan concurrent Cloud Agents is separate — Ultra limit is why creates 400.",
  );

  const finished = await pruneFinishedCloudAgents({ memory });
  console.log(
    `Archived finished (from memory/PR): ${finished.archived.length}`,
    finished.errors.length ? `errors=${finished.errors.length}` : "",
  );

  const live = await listCloudAgents({ includeArchived: false });
  console.log(`ACTIVE Cloud Agents now: ${live.length}`);
  for (const a of live.slice(0, 30)) {
    console.log(`  ${a.id}  ${a.status}  ${(a.name || "").slice(0, 60)}`);
  }

  // Archive excess ACTIVE agents beyond seat budget (oldest first), leave 0–1 for tests.
  const keepAgents = Math.min(1, maxSeats);
  if (live.length > keepAgents) {
    const byAge = [...live].sort((a, b) =>
      (a.createdAt || "").localeCompare(b.createdAt || ""),
    );
    const toArchive = byAge.slice(0, Math.max(0, byAge.length - keepAgents));
    for (const a of toArchive) {
      try {
        await archiveCloudAgent({ agentId: a.id });
        console.log(`archived excess ${a.id}`);
      } catch (e) {
        console.log(`FAIL archive ${a.id}: ${e instanceof Error ? e.message : e}`);
      }
    }
  }

  const after = await listCloudAgents({ includeArchived: false });
  console.log(`ACTIVE Cloud Agents after prune: ${after.length}`);
}

async function main() {
  await closeOpenIssues();
  await pruneJobs();
  await pruneAgents();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
