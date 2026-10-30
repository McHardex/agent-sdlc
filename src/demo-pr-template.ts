import { mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { buildPrBody, loadPrTemplate } from "./prTemplate.ts";
import { checkDefinitionOfDone } from "./dod.ts";

const root = path.join(process.cwd(), ".data", "demo-pr-template-repo");
await rm(root, { recursive: true, force: true });
await mkdir(path.join(root, ".github"), { recursive: true });

const task = "Change the homepage title to Hello";

// 1) No template → agent fallback block only
const none = buildPrBody({ task, template: null });
console.log("no template", {
  usedTemplate: none.usedTemplate,
  appendedFallback: none.appendedFallback,
  dod: checkDefinitionOfDone({
    prUrl: "https://github.com/example/test/pull/1",
    task,
    prBody: none.prBody,
  }),
});

// 2) Repo template (Test plan) without the criterion → keep template, append agent block
await writeFile(
  path.join(root, ".github", "PULL_REQUEST_TEMPLATE.md"),
  "## Summary\n\n## Test plan\n- [ ] manual check\n",
);
const loaded = await loadPrTemplate(root);
const withTemplate = buildPrBody({ task, template: loaded });
console.log("template missing criterion", {
  usedTemplate: withTemplate.usedTemplate,
  appendedFallback: withTemplate.appendedFallback,
  hasSummary: withTemplate.prBody.includes("## Summary"),
  hasTestPlan: withTemplate.prBody.includes("## Test plan"),
  hasAgentVerification: withTemplate.prBody.includes("## Agent verification"),
  dod: checkDefinitionOfDone({
    prUrl: "https://github.com/example/test/pull/1",
    task,
    prBody: withTemplate.prBody,
  }),
});

// 3) Realistic template that already states the criterion under "Test plan"
//    → no agent fallback section appended
const rich = buildPrBody({
  task,
  template: `## Summary\nBrief change.\n\n## Test plan\n- [x] ${task}\n`,
});
console.log("template already covers criterion", {
  usedTemplate: rich.usedTemplate,
  appendedFallback: rich.appendedFallback,
  hasAgentVerification: rich.prBody.includes("## Agent verification"),
  dod: checkDefinitionOfDone({
    prUrl: "https://github.com/example/test/pull/1",
    task,
    prBody: rich.prBody,
  }),
});

// 4) GitHub issue tickets get Fixes #N so merge closes the issue
const fromIssue = buildPrBody({
  task: "GH-4: Change the homepage title to Hello from GitHub tracker",
  template: null,
});
console.log("github issue closing", {
  hasFixes: fromIssue.prBody.includes("Fixes #4"),
});
if (!fromIssue.prBody.includes("Fixes #4")) {
  throw new Error("expected Fixes #4 in PR body for GH-4 ticket");
}

await rm(root, { recursive: true, force: true });
