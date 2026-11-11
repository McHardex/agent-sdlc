import { readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  deriveAcceptanceCriteria,
  formatCriteriaFallbackSection,
  prBodyCoversCriteria,
} from "./acceptance.ts";

const FACTORY_DEFAULT_REL = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "templates",
  "factory-default-pull_request_template.md",
);

let cachedFactoryDefault: string | null = null;

/** Default PR skeleton when a coding repo has no GitHub template (factory-owned). */
export function factoryDefaultPrTemplate(): string {
  if (cachedFactoryDefault) return cachedFactoryDefault;
  cachedFactoryDefault = readFileSync(FACTORY_DEFAULT_REL, "utf8");
  return cachedFactoryDefault;
}

/** Common GitHub PR template locations (first hit wins). */
const TEMPLATE_CANDIDATES = [
  ".github/PULL_REQUEST_TEMPLATE.md",
  ".github/pull_request_template.md",
  "docs/pull_request_template.md",
  "PULL_REQUEST_TEMPLATE.md",
];

/**
 * Load a repo's PR template from a local checkout, if any.
 * Also checks `.github/PULL_REQUEST_TEMPLATE/*.md` (first file by name).
 */
export async function loadPrTemplate(repoDir: string): Promise<string | null> {
  for (const rel of TEMPLATE_CANDIDATES) {
    try {
      return await readFile(path.join(repoDir, rel), "utf8");
    } catch {
      // try next
    }
  }

  try {
    const dir = path.join(repoDir, ".github", "PULL_REQUEST_TEMPLATE");
    const files = (await readdir(dir))
      .filter((name) => name.endsWith(".md"))
      .sort();
    if (files[0]) {
      return await readFile(path.join(dir, files[0]), "utf8");
    }
  } catch {
    // no template dir
  }

  return null;
}

/**
 * When the task starts with a GitHub ticket id, return `Fixes #N`
 * so merging the PR auto-closes the issue (same-repo PR).
 */
export function githubIssueClosingLine(task: string): string | null {
  const match = task.match(
    /^(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#|GH-)(\d+)\b/i,
  );
  return match ? `Fixes #${match[1]}` : null;
}

/**
 * Build a PR body: prefer the repo template; ensure criteria text is present.
 * If the template already mentions each criterion (any heading), keep it.
 * Otherwise append an agent-owned verification block — do not invent a fake
 * "## Acceptance" section as if the repo defined it.
 * GitHub-sourced tickets also get a `Fixes #N` line for auto-close on merge.
 */
export function buildPrBody({
  task,
  template,
}: {
  task: string;
  template: string | null;
}): { prBody: string; usedTemplate: boolean; appendedFallback: boolean } {
  const criteria = deriveAcceptanceCriteria(task);
  const fallback = formatCriteriaFallbackSection(criteria);
  const agentNote = "_Opened by agent-sdlc Cloud Agent Coder._";
  const closes = githubIssueClosingLine(task);

  const withClosing = (body: string) => {
    if (!closes) return body;
    const issueNum = closes.match(/#(\d+)/)?.[1];
    if (
      issueNum &&
      new RegExp(`\\b(fixes|closes|resolves)\\s+#${issueNum}\\b`, "i").test(
        body,
      )
    ) {
      return body;
    }
    return [body, "", closes].join("\n");
  };

  const trimmed = (template?.trim() || factoryDefaultPrTemplate()).trim();
  const fromRepo = Boolean(template?.trim());
  if (prBodyCoversCriteria({ prBody: trimmed, criteria })) {
    return {
      usedTemplate: fromRepo,
      appendedFallback: false,
      prBody: withClosing([trimmed, "", agentNote].join("\n")),
    };
  }

  return {
    usedTemplate: fromRepo,
    appendedFallback: true,
    prBody: withClosing([trimmed, "", fallback, "", agentNote].join("\n")),
  };
}
