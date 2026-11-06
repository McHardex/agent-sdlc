import { describe, expect, it } from "vitest";
import {
  autoCreatePrOnAgentStart,
  heavyBandPrMattVerificationReady,
} from "../src/cloudAgentCoder.ts";

describe("autoCreatePrOnAgentStart", () => {
  it("keeps autoCreatePR on for light or unset band", () => {
    expect(autoCreatePrOnAgentStart("light")).toBe(true);
    expect(autoCreatePrOnAgentStart(undefined)).toBe(true);
  });

  it("turns autoCreatePR off for heavy band", () => {
    expect(autoCreatePrOnAgentStart("heavy")).toBe(false);
  });
});

describe("heavyBandPrMattVerificationReady", () => {
  it("requires filled Spec and Standards in Verification", () => {
    expect(
      heavyBandPrMattVerificationReady(
        [
          "## Verification",
          "- Band: heavy",
          "- Pre-PR Matt review: completed (Spec + Standards clean)",
          "- Spec: Matches ticket only",
          "- Standards: Follows repo patterns",
        ].join("\n"),
      ),
    ).toBe(true);
    expect(
      heavyBandPrMattVerificationReady(
        [
          "## Verification",
          "- Band: heavy",
          "- Spec: (one sentence)",
          "- Standards: (one sentence)",
        ].join("\n"),
      ),
    ).toBe(false);
  });
});
