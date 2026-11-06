/**
 * Factory-owned Matt skill updates — check lock / registry ~every 60 days.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FACTORY_SKILL_IDS } from "./skillPlaybooks.ts";
import { readJsonFileOrNull } from "./jsonFile.ts";
import { log } from "./log.ts";
import type { MemoryPort, NotifierPort } from "./ports.ts";
import { dataRoot } from "./workspace.ts";

const STATE_FILE = "skills-check.json";
const MIN_INTERVAL_MS = 60 * 24 * 60 * 60 * 1000; // ~60 days

type SkillsCheckState = {
  lastCheckAt: string;
  lastResult?: string;
};

function statePath(): string {
  return path.join(dataRoot(), STATE_FILE);
}

async function readState(): Promise<SkillsCheckState | null> {
  return readJsonFileOrNull<SkillsCheckState>(statePath());
}

function writeState(state: SkillsCheckState): void {
  fs.mkdirSync(dataRoot(), { recursive: true });
  fs.writeFileSync(statePath(), JSON.stringify(state, null, 2) + "\n");
}

function runSkillsCheck(): Promise<{ ok: boolean; output: string }> {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  return new Promise((resolve) => {
    const child = spawn(
      "npx",
      ["skills", "check", ...FACTORY_SKILL_IDS],
      {
        cwd: root,
        env: process.env,
        shell: false,
      },
    );
    let out = "";
    child.stdout?.on("data", (d) => {
      out += String(d);
    });
    child.stderr?.on("data", (d) => {
      out += String(d);
    });
    child.on("close", (code) => {
      resolve({ ok: code === 0, output: out.slice(0, 4000) });
    });
    child.on("error", (err) => {
      resolve({ ok: false, output: err.message });
    });
  });
}

function looksLikeUpdate(output: string): boolean {
  return /update|outdated|newer|available|changed/i.test(output);
}

/**
 * Periodic check. Returns whether we notified / opened a ticket signal.
 */
export async function runFactorySkillsCheck(input: {
  notifier: NotifierPort;
  memory?: MemoryPort;
  /** Force even if interval not elapsed (tests / manual). */
  force?: boolean;
}): Promise<{ checked: boolean; updates: boolean; detail: string }> {
  const prev = await readState();
  const now = Date.now();
  if (
    !input.force &&
    prev?.lastCheckAt &&
    now - Date.parse(prev.lastCheckAt) < MIN_INTERVAL_MS
  ) {
    return {
      checked: false,
      updates: false,
      detail: "skipped-interval",
    };
  }

  const result = await runSkillsCheck();
  const updates = looksLikeUpdate(result.output) || !result.ok;
  writeState({
    lastCheckAt: new Date().toISOString(),
    lastResult: result.output.slice(0, 500),
  });

  log.info("skills-check", "Factory skills check finished", {
    ok: result.ok,
    updates,
  });

  if (updates) {
    await input.notifier.notify({
      title: "Matt skills updates available",
      body: [
        "Factory skill check found updates (or check failed).",
        "Skills: " + FACTORY_SKILL_IDS.join(", "),
        "",
        "Open/label an agent ticket to bump skills-lock and reinstall:",
        "`npx skills update` then keep matt-pocock-code-review rename.",
        "",
        result.output.slice(0, 800) || "(no output)",
      ].join("\n"),
    });
  }

  return {
    checked: true,
    updates,
    detail: result.output.slice(0, 200) || (result.ok ? "ok" : "fail"),
  };
}
