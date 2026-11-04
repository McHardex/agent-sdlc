import { describe, expect, it } from "vitest";
import { checkDefinitionOfDone } from "../src/dod.ts";
import {
  formatVerificationSectionTemplate,
  formatVerifyBrief,
  pickVerifyBand,
  prBodyHasVerification,
} from "../src/verifyContract.ts";

describe("pickVerifyBand", () => {
  it("picks light for docs-only and P2", () => {
    expect(
      pickVerifyBand({
        task: "Fix typo in docs/README.md wording",
      }),
    ).toBe("light");
    expect(
      pickVerifyBand({
        task: "Tweak copy on the landing page",
        priority: "P2",
      }),
    ).toBe("light");
  });

  it("picks heavy for src / P0-P1 code work", () => {
    expect(
      pickVerifyBand({
        task: "Implement rate limit in src/api.ts",
        priority: "P0",
      }),
    ).toBe("heavy");
    expect(
      pickVerifyBand({
        task: "Add unit tests for scheduler",
        priority: "P1",
      }),
    ).toBe("heavy");
  });
});

describe("prBodyHasVerification", () => {
  it("requires a filled Verification section", () => {
    expect(prBodyHasVerification("## Verification\n")).toBe(false);
    expect(
      prBodyHasVerification(
        [
          "## Verification",
          "- Band: light",
          "- Checked files: README.md",
          "- Result: matches ticket",
        ].join("\n"),
      ),
    ).toBe(true);
  });
});

describe("checkDefinitionOfDone + Verification", () => {
  const task = "AC: Rename helper to loadConfig";
  const prUrl = "https://github.com/a/b/pull/9";

  it("fails without Verification even when criteria are present", () => {
    const dod = checkDefinitionOfDone({
      prUrl,
      task,
      prBody: "## Agent verification\n- [x] Rename helper to loadConfig",
    });
    expect(dod.ok).toBe(false);
    expect(dod.reasons.some((r) => /Verification/i.test(r))).toBe(true);
  });

  it("passes with criteria + Verification", () => {
    const dod = checkDefinitionOfDone({
      prUrl,
      task,
      prBody: [
        "## Agent verification",
        "- [x] Rename helper to loadConfig",
        "",
        formatVerificationSectionTemplate("light"),
        "- Checked files: src/config.ts",
        "- Result: renamed; matches ticket",
      ].join("\n"),
    });
    expect(dod.ok).toBe(true);
  });
});

describe("formatVerifyBrief", () => {
  it("mentions Verification for both bands", () => {
    expect(formatVerifyBrief("light")).toMatch(/Verification/);
    expect(formatVerifyBrief("heavy")).toMatch(/npm test|vitest|typecheck/i);
  });
});
