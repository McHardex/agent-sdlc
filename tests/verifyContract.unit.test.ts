import { describe, expect, it } from "vitest";
import { checkPrReadiness } from "../src/prReadinessCheck.ts";
import {
  formatVerificationSectionTemplate,
  formatVerifyBrief,
  pickVerifyBand,
  prBodyHasHeavyMattVerification,
  prBodyHasVerification,
  requiresPrePrMattReview,
} from "../src/verifyContract.ts";

describe("pickVerifyBand", () => {
  it("uses the same pre-PR review for docs, copy, and code", () => {
    expect(
      pickVerifyBand({
        task: "Fix typo in docs/README.md wording",
      }),
    ).toBe("heavy");
    expect(
      pickVerifyBand({
        task: "Tweak copy on the landing page",
        priority: "P2",
      }),
    ).toBe("heavy");
  });

  it("picks heavy for code work, including P2", () => {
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
    expect(
      pickVerifyBand({
        task: "Stop a second Cloud Agent when one is already running",
        priority: "P2",
      }),
    ).toBe("heavy");
  });
});

describe("requiresPrePrMattReview", () => {
  it("is required only for heavy", () => {
    expect(requiresPrePrMattReview("heavy")).toBe(true);
    expect(requiresPrePrMattReview("light")).toBe(false);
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

describe("checkPrReadiness + Verification", () => {
  const task = "AC: Rename helper to loadConfig";
  const prUrl = "https://github.com/a/b/pull/9";

  it("fails without Verification even when criteria are present", () => {
    const readiness = checkPrReadiness({
      prUrl,
      task,
      prBody: "## Agent verification\n- [x] Rename helper to loadConfig",
    });
    expect(readiness.ok).toBe(false);
    expect(readiness.reasons.some((r) => /Verification/i.test(r))).toBe(true);
  });

  it("passes with criteria + Verification", () => {
    const readiness = checkPrReadiness({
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
      verifyBand: "light",
    });
    expect(readiness.ok).toBe(true);
  });

  it("heavy band requires Matt Spec+Standards evidence in Verification", () => {
    const heavyTask = "AC: Rename helper to loadConfig in src/foo.ts";
    const heavyTemplateBody = [
      "## Agent verification",
      "- [x] Rename helper to loadConfig in src/foo.ts",
      "",
      formatVerificationSectionTemplate("heavy"),
    ].join("\n");
    const lightOnly = checkPrReadiness({
      prUrl,
      task: heavyTask,
      prBody: heavyTemplateBody,
      verifyBand: "heavy",
    });
    expect(lightOnly.ok).toBe(false);
    expect(lightOnly.reasons).toContain(
      "PR body ## Verification must show pre-PR Matt Spec+Standards completion (heavy band)",
    );

    const heavyOk = checkPrReadiness({
      prUrl,
      task: heavyTask,
      prBody: [
        "## Agent verification",
        "- [x] Rename helper to loadConfig in src/foo.ts",
        "",
        "## Verification",
        "- Band: heavy",
        "- Pre-PR Matt review: completed (Spec + Standards clean)",
        "- Commands run: npx vitest run",
        "- Spec: matches AC rename only",
        "- Standards: follows repo patterns",
      ].join("\n"),
      verifyBand: "heavy",
    });
    expect(heavyOk.ok).toBe(true);
  });
});

describe("prBodyHasHeavyMattVerification", () => {
  it("accepts filled Spec and Standards lines", () => {
    expect(
      prBodyHasHeavyMattVerification(
        [
          "## Verification",
          "- Spec: Matches ticket rename only",
          "- Standards: No new smells in config module",
        ].join("\n"),
      ),
    ).toBe(true);
  });
});

describe("formatVerifyBrief", () => {
  it("light skips pre-PR Matt and still fills Verification", () => {
    const brief = formatVerifyBrief("light");
    expect(brief).toMatch(/Verification/);
    expect(brief).toMatch(/Skip the pre-PR matt-pocock-code-review/i);
    expect(brief).not.toMatch(/REQUIRED PHASE/i);
  });

  it("heavy requires Matt review phase with open-PR as the last step", () => {
    const brief = formatVerifyBrief("heavy");
    expect(brief).toMatch(/REQUIRED PHASE/i);
    expect(brief).toMatch(/matt-pocock-code-review/);
    expect(brief).toMatch(/Spec/);
    expect(brief).toMatch(/Standards/);
    expect(brief).toMatch(/npm test|vitest|typecheck/i);
    expect(brief).toMatch(/git diff.*\.\.\.HEAD/i);
    expect(brief).toMatch(/Do not ask the human for a fixed point/i);

    const mattIdx = brief.search(/matt-pocock-code-review/i);
    const openIdx = brief.search(
      /ONLY THEN — last step — open the pull request|Opening the PR is the final step/i,
    );
    expect(mattIdx).toBeGreaterThanOrEqual(0);
    expect(openIdx).toBeGreaterThan(mattIdx);
  });
});
