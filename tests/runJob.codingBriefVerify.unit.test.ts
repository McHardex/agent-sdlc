import { describe, expect, it } from "vitest";
import { appendVerifyBriefToCodingTask } from "../src/runJob/codingBriefVerify.ts";

describe("appendVerifyBriefToCodingTask", () => {
  it("sets prePrMattRequired for heavy and appends Matt phase before open PR", () => {
    const { codingBrief, prePrMattRequired } = appendVerifyBriefToCodingTask({
      codingBrief: "Implement feature X",
      verifyBand: "heavy",
    });
    expect(prePrMattRequired).toBe(true);
    expect(codingBrief).toMatch(/REQUIRED PHASE/i);
    expect(codingBrief).toMatch(/matt-pocock-code-review/i);
    const mattIdx = codingBrief.search(/matt-pocock-code-review/i);
    const openIdx = codingBrief.search(/open the pull request|final step/i);
    expect(openIdx).toBeGreaterThan(mattIdx);
  });

  it("skips prePrMattRequired for light band", () => {
    const { codingBrief, prePrMattRequired } = appendVerifyBriefToCodingTask({
      codingBrief: "Docs tweak",
      verifyBand: "light",
    });
    expect(prePrMattRequired).toBe(false);
    expect(codingBrief).toMatch(/Skip the pre-PR matt-pocock-code-review/i);
    expect(codingBrief).not.toMatch(/REQUIRED PHASE/i);
  });

  it("includes stack layer note when stacked", () => {
    const { codingBrief } = appendVerifyBriefToCodingTask({
      codingBrief: "Layer task",
      verifyBand: "heavy",
      stackedPrId: "GH-1",
      stackedPrLayer: 2,
    });
    expect(codingBrief).toMatch(/Stack layer 2 only/);
  });
});
