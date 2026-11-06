import { describe, expect, it } from "vitest";
import {
  canonicalStackedPrBranch,
  stackedPrBranchSuffixGuidance,
} from "../src/stackedPrs.ts";
import {
  buildStackedPrMergeGuide,
  mergeableStackedPrPrefix,
  pickStackedPrForGuide,
  summarizeStackedPrsForAsk,
} from "../src/stackedPrMergeGuide.ts";
import type { StackedPrManifest } from "../src/stackedPrs.ts";

describe("canonicalStackedPrBranch", () => {
  it("builds short stack/ ticket paths", () => {
    expect(
      canonicalStackedPrBranch({
        ticketId: "GH-47",
        layerIndex: 1,
        title: "SignupPrefs schema and validation",
      }),
    ).toBe("stack/GH-47/s01-signupprefs-schema-and-validation");
  });
});

describe("stackedPrBranchSuffixGuidance", () => {
  it("mentions GitHub stacked PRs and canonical rewrite", () => {
    expect(stackedPrBranchSuffixGuidance(2)).toMatch(/GitHub stacked/i);
    expect(stackedPrBranchSuffixGuidance(2)).toMatch(/s02/);
  });
});

describe("mergeableStackedPrPrefix + merge guide", () => {
  const base: StackedPrManifest = {
    ticketId: "GH-47",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    sourceText: "stack me",
    repoUrl: "https://github.com/McHardex/agent-sdlc.git",
    reason: "test",
    githubStackedPrNumber: 3,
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
    expect(mergeableStackedPrPrefix(base).map((l) => l.index)).toEqual([1]);
  });

  it("builds a merge guide with GitHub-stack-only steps and no auto-merge claim", () => {
    const guide = buildStackedPrMergeGuide(base);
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

describe("stack facts for Manager LLM", () => {
  it("summarizes mergeable prefix and picks by ticket hint", () => {
    const stack: StackedPrManifest = {
      ticketId: "GH-47",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      sourceText: "stack me",
      repoUrl: "https://github.com/McHardex/agent-sdlc.git",
      reason: "test",
      githubStackedPrNumber: 3,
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
    const facts = summarizeStackedPrsForAsk([stack]);
    expect(facts).toMatch(/GH-47/);
    expect(facts).toMatch(/mergeable_prefix=yes/);
    expect(facts).toMatch(/PR #50/);
    expect(pickStackedPrForGuide([stack], "GH-47")?.ticketId).toBe("GH-47");
  });
});
