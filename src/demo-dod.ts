import { checkDefinitionOfDone } from "./dod.ts";
import {
  deriveAcceptanceCriteria,
  formatCriteriaFallbackSection,
} from "./acceptance.ts";

const task = "Change the homepage title to Hello from agent";
const criteria = deriveAcceptanceCriteria(task);

console.log(
  "ok via agent fallback",
  checkDefinitionOfDone({
    prUrl: "https://github.com/housinganywhere/agent-sdlc-sandbox/pull/1",
    task,
    prBody: ["Opened by agent.", "", formatCriteriaFallbackSection(criteria)].join(
      "\n",
    ),
  }),
);

console.log(
  "ok via test plan wording (no Acceptance heading)",
  checkDefinitionOfDone({
    prUrl: "https://github.com/housinganywhere/agent-sdlc-sandbox/pull/1",
    task,
    prBody: `## Summary\n\n## Test plan\n- [x] ${task}\n`,
  }),
);

console.log(
  "missing criteria text",
  checkDefinitionOfDone({
    prUrl: "https://github.com/housinganywhere/agent-sdlc-sandbox/pull/1",
    task,
    prBody: "Opened by agent.\n## Test plan\n- [ ] something unrelated\n",
  }),
);

console.log(
  "bad url + empty task",
  checkDefinitionOfDone({
    prUrl: "https://github.com/example/test/pull/dedupe",
    task: "",
    prBody: "",
  }),
);

console.log(
  "explicit AC lines",
  deriveAcceptanceCriteria(
    "Fix login\nAC: shows error on bad password\nAC: redirects on success",
  ),
);
