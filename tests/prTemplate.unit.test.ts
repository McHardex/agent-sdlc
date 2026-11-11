import { describe, expect, it } from "vitest";
import {
  buildPrBody,
  factoryDefaultPrTemplate,
  githubIssueClosingLine,
} from "../src/prTemplate.ts";

describe("factoryDefaultPrTemplate", () => {
  it("includes functional sections without GitLab comment-command boilerplate", () => {
    const tpl = factoryDefaultPrTemplate();
    expect(tpl).toMatch(/## Summary of changes/);
    expect(tpl).toMatch(/## Product requirements/);
    expect(tpl).toMatch(/## How to test/);
    expect(tpl).toMatch(/## Test cases/);
    expect(tpl).toMatch(/## Verification/);
    expect(tpl).not.toMatch(/comment commands/i);
  });
});

describe("buildPrBody", () => {
  it("uses the factory default when the repo has no template", () => {
    const task = "McHardex/agent-sdlc#99\n- Done when: operator shows honest PR status";
    const { prBody, usedTemplate, appendedFallback } = buildPrBody({
      task,
      template: null,
    });
    expect(prBody).toMatch(/## Summary of changes/);
    expect(prBody).toMatch(/## Verification/);
    expect(prBody).toMatch(/operator shows honest PR status/i);
    expect(usedTemplate).toBe(false);
    expect(appendedFallback).toBe(true);
    expect(githubIssueClosingLine(task)).toBe("Fixes #99");
    expect(prBody).toContain("Fixes #99");
  });

  it("extends a repo template and appends criteria when missing", () => {
    const task = "GH-1\n- Done when: cache invalidates on toggle";
    const { prBody, usedTemplate, appendedFallback } = buildPrBody({
      task,
      template: "## Summary\n\nSmall fix.\n",
    });
    expect(prBody).toContain("## Summary");
    expect(prBody).toMatch(/cache invalidates on toggle/i);
    expect(usedTemplate).toBe(true);
    expect(appendedFallback).toBe(true);
  });
});
