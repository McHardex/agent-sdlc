/**
 * Temporary CoderPort: E2B sandbox + scripted README edit + GitHub PR.
 * Not a DIY explore/edit agent — swap for Cursor Cloud Agents when org access allows.
 */
import "dotenv/config";
import { Sandbox } from "@e2b/code-interpreter";
import type { CoderPort } from "./ports.ts";
import { buildPrBody, loadPrTemplate } from "./prTemplate.ts";
import { resolveGithubToken } from "./githubAuth.ts";

/** Thin coder only edits README title — derive text from the ticket when possible. */
function homepageTitleLine(task: string): string {
  const cleaned = task.replace(/^GH-\d+:\s*/i, "").trim();
  const fromPhrase =
    cleaned.match(/title to (.+?)(?:\.|\n|$)/i)?.[1]?.trim() ??
    cleaned.match(/Hello from [^\n.]+/i)?.[0]?.trim();
  const title = fromPhrase || `Hello from agent ${Date.now()}`;
  return `Homepage title: ${title}\n`;
}

export const coder: CoderPort = {
  async startTask({ repoUrl, task }) {
    const githubToken = resolveGithubToken();

    const sandbox = await Sandbox.create();
    const repoDir = "/home/user/repo";
    const branch = `agent/${Date.now()}`;

    try {
      const authUrl = repoUrl.replace(
        "https://",
        `https://x-access-token:${githubToken}@`,
      );

      const clone = await sandbox.commands.run(
        `git clone ${authUrl} ${repoDir}`,
      );
      if (clone.exitCode !== 0) {
        throw new Error(`clone failed: ${clone.stderr}`);
      }

      // Fixed sandbox task on purpose — no repo-wide search/edit loop.
      const readme = homepageTitleLine(task);
      await sandbox.files.write(`${repoDir}/README.md`, readme);

      const git = await sandbox.commands.run(`
        cd ${repoDir} &&
        git config user.email "bot@agent-sdlc.local" &&
        git config user.name "agent-sdlc" &&
        git checkout -b ${branch} &&
        git add README.md &&
        git commit -m "chore: ${task.replace(/"/g, "").slice(0, 72)}" &&
        git push -u origin ${branch}
      `);
      if (git.exitCode !== 0) {
        throw new Error(`git failed: ${git.stderr || git.stdout}`);
      }

      const path = new URL(repoUrl.replace(/\.git$/, "")).pathname.replace(
        /^\//,
        "",
      );
      // Prefer the repo's PR template; fall back to our Acceptance-only body.
      const template = await loadPrTemplate(repoDir);
      const { prBody } = buildPrBody({ task, template });

      const prRes = await fetch(`https://api.github.com/repos/${path}/pulls`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${githubToken}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        body: JSON.stringify({
          title: task,
          head: branch,
          base: "main",
          body: prBody,
        }),
      });

      if (!prRes.ok) {
        throw new Error(`PR failed: ${prRes.status} ${await prRes.text()}`);
      }

      const pr = (await prRes.json()) as { html_url: string };
      return { prUrl: pr.html_url, prBody, branch };
    } finally {
      await sandbox.kill();
    }
  },
  async followUp({ repoUrl, branch, comment }) {
    const githubToken = resolveGithubToken();
    const sandbox = await Sandbox.create();
    const repoDir = "/home/user/repo";
  
    try {
      const authUrl = repoUrl.replace(
        "https://",
        `https://x-access-token:${githubToken}@`,
      );
  
      const clone = await sandbox.commands.run(
        `git clone --branch ${branch} ${authUrl} ${repoDir}`,
      );
      if (clone.exitCode !== 0) {
        throw new Error(`clone failed: ${clone.stderr}`);
      }
  
      const note = comment.replace(/\s+/g, " ").slice(0, 120);
      await sandbox.files.write(
        `${repoDir}/README.md`,
        `Homepage title: Hello from agent\n\nFollow-up (${Date.now()}): ${note}\n`,
      );
  
      const git = await sandbox.commands.run(`
        cd ${repoDir} &&
        git config user.email "bot@agent-sdlc.local" &&
        git config user.name "agent-sdlc" &&
        git add README.md &&
        git commit -m "fix: address review comment" &&
        git push
      `);
      if (git.exitCode !== 0) {
        throw new Error(`git failed: ${git.stderr || git.stdout}`);
      }
  
      return { pushed: true as const };
    } finally {
      await sandbox.kill();
    }
  },
};
