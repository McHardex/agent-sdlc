/**
 * Nightly health check, before the morning card.
 * Live canary and fix issues run in production only, unless
 * AGENT_SDLC_HEALTH_LIVE=1. Dev still runs the free checks and records them.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inngest } from "./client.ts";
import { listCloudAgents } from "./cloudAgentPrune.ts";
import { closeCanaryOnGithub, openHealthIssue } from "./healthGithub.ts";
import { runHealthCheck } from "./healthCheck.ts";
import { runTelegramRoundTrip } from "./healthRoundTrip.ts";
import { loadHealthState, saveHealthState } from "./healthState.ts";
import { recordJournal } from "./journal.ts";
import { log } from "./log.ts";
import { memory } from "./memory.ts";
import { notifierConfigured } from "./notifierSettings.ts";
import { runtimeEnv } from "./workspacePaths.ts";
import { getEffectiveSettings } from "./workspace.ts";
import { HEALTH_CRON } from "./factorySchedule.ts";

export { HEALTH_CRON };

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COMMAND_MS = 15 * 60 * 1000;

export function healthLiveSideEffects(): boolean {
  const flag = process.env.AGENT_SDLC_HEALTH_LIVE?.trim();
  if (flag === "1") return true;
  if (flag === "0") return false;
  return runtimeEnv() === "production";
}

function runCommand(name: "vitest" | "stacked_smoke"): Promise<{ ok: boolean; detail: string }> {
  const script = name === "vitest"
    ? path.join(repoRoot, "node_modules", "vitest", "vitest.mjs")
    : path.join(repoRoot, "node_modules", "tsx", "dist", "cli.mjs");
  const args = name === "vitest"
    ? [script, "run"]
    : [script, path.join(repoRoot, "src", "smoke-stacked-pr-stress.ts")];
  const env = { ...process.env };
  if (name === "stacked_smoke") {
    env.JUDGE_API_KEY = "";
    env.CLOUD_AGENT_CODER_API_KEY = "";
    env.VITEST = "true";
  }
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: repoRoot, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, COMMAND_MS);
    child.stdout?.on("data", (chunk: Buffer) => {
      out = (out + chunk.toString()).slice(-4000);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      out = (out + chunk.toString()).slice(-4000);
    });
    let settled = false;
    const finish = (result: { ok: boolean; detail: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    child.on("close", (code) => {
      const tail = out.trim().split("\n").slice(-3).join(" ").slice(0, 300);
      finish({
        ok: code === 0 && !timedOut,
        detail: timedOut ? "Timed out after 15 minutes." : tail || `exit ${code ?? "killed"}`,
      });
    });
    child.on("error", (error) => {
      finish({ ok: false, detail: error.message });
    });
  });
}

function codingRepo(repoUrl: string): string | undefined {
  const match = repoUrl.match(/github\.com[/:]([^/\s]+)\/([^/\s.]+)/i);
  if (!match) return undefined;
  return `${match[1]}/${match[2]!.replace(/\.git$/, "")}`;
}

export async function runNightlyHealth() {
  const settings = await getEffectiveSettings();
  const telegram = settings.notifierSettings;
  const repliesCanArrive =
    telegram.kind === "telegram" && notifierConfigured(telegram);
  let liveAgentIds: string[] | undefined;
  try {
    liveAgentIds = (await listCloudAgents()).map((agent) => agent.id);
  } catch (error) {
    log.warn("health", "Could not list Cloud Agents — only agent-less running jobs count as stuck", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  const { report, state } = await runHealthCheck({
    allowLiveSideEffects: healthLiveSideEffects(),
    repliesCanArrive,
    jobs: await memory.listJobs(),
    ...(liveAgentIds ? { liveAgentIds } : {}),
    state: await loadHealthState(),
    ...(codingRepo(settings.codingRepoUrl) ? { codingRepo: codingRepo(settings.codingRepoUrl) } : {}),
    runCommand,
    roundTrip: runTelegramRoundTrip,
    openIssue: openHealthIssue,
    closeCanary: closeCanaryOnGithub,
  });
  await saveHealthState(state);
  await recordJournal({
    kind: "health_check",
    fields: {
      ok: report.ok,
      failed: report.failed.join(",") || "none",
      stabilization: report.stabilization,
      ...(report.fixIssue ? { fixIssue: report.fixIssue } : {}),
    },
  });
  log.info("health", "Nightly health check finished", {
    ok: report.ok,
    failed: report.failed,
    stabilization: report.stabilization,
  });
  return report;
}

export const healthWorker = inngest.createFunction(
  {
    id: "health-check",
    triggers: [{ cron: HEALTH_CRON }],
  },
  async ({ step }) => {
    const report = await step.run("health-check", () => runNightlyHealth());
    return { ok: report.ok, failed: report.failed, stabilization: report.stabilization };
  },
);
