import { describe, expect, it } from "vitest";
import {
  canonicalStackBranch,
  stackBranchSuffixGuidance,
} from "../src/stack.ts";
import {
  buildStackMergeGuide,
  mergeablePrefix,
  pickStackForGuide,
  summarizeStacksForAsk,
} from "../src/stackMergeGuide.ts";
import type { StackManifest } from "../src/stack.ts";

describe("canonicalStackBranch", () => {
  it("builds short stack/ ticket paths", () => {
    expect(
      canonicalStackBranch({
        ticketId: "GH-47",
        layerIndex: 1,
        title: "SignupPrefs schema and validation",
      }),
    ).toBe("stack/GH-47/s01-signupprefs-schema-and-validation");
  });
});

describe("stackBranchSuffixGuidance", () => {
  it("mentions GitHub stacked PRs and canonical rewrite", () => {
    expect(stackBranchSuffixGuidance(2)).toMatch(/GitHub stacked/i);
    expect(stackBranchSuffixGuidance(2)).toMatch(/s02/);
  });
});

describe("mergeablePrefix + merge guide", () => {
  const base: StackManifest = {
    ticketId: "GH-47",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    sourceText: "stack me",
    repoUrl: "https://github.com/McHardex/agent-sdlc.git",
    reason: "test",
    githubStackNumber: 3,
    layers: [
      {
        index: 1,
        title: "schema",
        scope: "types",
        acceptance: "green",
        status: "ci_green",
        prUrl: "https://github.com/McHardex/agent-sdlc/pull/50",
        branch: "stack/GH-47/s01-schema",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        index: 2,
        title: "helper",
        scope: "rw",
        acceptance: "green",
        status: "pr_opened",
        prUrl: "https://github.com/McHardex/agent-sdlc/pull/51",
        branch: "stack/GH-47/s02-helper",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        index: 3,
        title: "ui",
        scope: "wire",
        acceptance: "green",
        status: "planned",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  };

  it("takes only contiguous bottom ci_green layers", () => {
    expect(mergeablePrefix(base).map((l) => l.index)).toEqual([1]);
  });

  it("builds a merge guide with GitHub-stack-only steps and no auto-merge claim", () => {
    const guide = buildStackMergeGuide(base);
    expect(guide?.readyPrefix).toEqual([1]);
    expect(guide?.body).toMatch(/merge guide/i);
    expect(guide?.body).toMatch(/gh stack merge/i);
    expect(guide?.body).toMatch(/Merge stack/i);
    expect(guide?.body).not.toMatch(/if the (?:repo|wrapper) uses/i);
    expect(guide?.body).not.toMatch(/github\/gh-stack/i);
    expect(guide?.body).toMatch(/will not merge for you/i);
    expect(guide?.body).toMatch(/GitHub stack #3/);
  });
});

describe("stack facts for Manager Ask", () => {
  it("summarizes mergeable prefix and picks by ticket hint", () => {
    const stack: StackManifest = {
      ticketId: "GH-47",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      sourceText: "stack me",
      repoUrl: "https://github.com/McHardex/agent-sdlc.git",
      reason: "test",
      githubStackNumber: 3,
      layers: [
        {
          index: 1,
          title: "schema",
          scope: "types",
          acceptance: "green",
          status: "ci_green",
          prUrl: "https://github.com/McHardex/agent-sdlc/pull/50",
          branch: "stack/GH-47/s01-schema",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
        {
          index: 2,
          title: "ui",
          scope: "wire",
          acceptance: "green",
          status: "planned",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    };
    const facts = summarizeStacksForAsk([stack]);
    expect(facts).toMatch(/GH-47/);
    expect(facts).toMatch(/mergeable_prefix=yes/);
    expect(facts).toMatch(/PR #50/);
    expect(pickStackForGuide([stack], "GH-47")?.ticketId).toBe("GH-47");
  });
});
