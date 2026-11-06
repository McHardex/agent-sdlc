import { describe, expect, it, vi } from "vitest";
import {
  isPostPrQualityGateClean,
  qualityGateFindingCount,
  runPostPrQualityGateWithFixes,
} from "../src/runJob/postPrQualityGate.ts";
import { MAX_POST_PR_QUALITY_GATE_ROUNDS } from "../src/runJob/types.ts";
import { fakeCoder, fakeStartTaskResult, memoryStub } from "./helpers.ts";

describe("qualityGateFindingCount / isPostPrQualityGateClean", () => {
  it("counts spec and standards axes", () => {
    expect(
      qualityGateFindingCount({
        clean: false,
        specFindings: ["a"],
        standardsFindings: ["b"],
        findings: [],
        summary: "",
      }),
    ).toBe(2);
    expect(
      isPostPrQualityGateClean({
        clean: true,
        specFindings: [],
        standardsFindings: [],
        findings: [],
        summary: "ok",
      }),
    ).toBe(true);
    expect(
      isPostPrQualityGateClean({
        clean: true,
        specFindings: ["leftover"],
        standardsFindings: [],
        findings: [],
        summary: "ok",
      }),
    ).toBe(false);
  });
});

describe("runPostPrQualityGateWithFixes", () => {
  it("re-reviews until clean within the round cap", async () => {
    let reviews = 0;
    const followUp = vi.fn(async () => ({ pushed: true as const }));
    const opened = fakeStartTaskResult({ task: "AC: x", prNumber: 1 });

    const result = await runPostPrQualityGateWithFixes({
      who: "GH-1",
      task: "AC: x",
      verifyBand: "light",
      opened,
      repoUrl: "https://github.com/o/r.git",
      memory: memoryStub(),
      coder: { ...fakeCoder(), followUp },
      qualityGate: async () => {
        reviews += 1;
        if (reviews === 1) {
          return {
            clean: false,
            specFindings: ["Spec mismatch"],
            standardsFindings: [],
            findings: ["Spec mismatch"],
            summary: "fix spec",
          };
        }
        return {
          clean: true,
          specFindings: [],
          standardsFindings: [],
          findings: [],
          summary: "clean",
        };
      },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.reviewRounds).toBe(2);
      expect(result.followUpCount).toBe(1);
    }
    expect(reviews).toBe(2);
    expect(followUp).toHaveBeenCalledTimes(1);
    expect(followUp.mock.calls[0]?.[0]?.comment).toMatch(/Spec axis/i);
  });

  it(`stops after ${MAX_POST_PR_QUALITY_GATE_ROUNDS} review rounds`, async () => {
    const followUp = vi.fn(async () => ({ pushed: true as const }));
    const opened = fakeStartTaskResult({ task: "AC: x", prNumber: 2 });

    const result = await runPostPrQualityGateWithFixes({
      who: "GH-2",
      task: "AC: x",
      verifyBand: "heavy",
      opened,
      repoUrl: "https://github.com/o/r.git",
      memory: memoryStub(),
      coder: { ...fakeCoder(), followUp },
      qualityGate: async () => ({
        clean: false,
        specFindings: [],
        standardsFindings: ["Smell"],
        findings: ["Smell"],
        summary: "dirty",
      }),
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reviewRounds).toBe(MAX_POST_PR_QUALITY_GATE_ROUNDS);
      expect(result.reason).toMatch(/3 review-fix rounds/i);
      expect(result.followUpCount).toBe(MAX_POST_PR_QUALITY_GATE_ROUNDS - 1);
    }
  });
});
