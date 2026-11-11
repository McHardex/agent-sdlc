import { describe, expect, it } from "vitest";
import {
  autoCreatePrOnAgentStart,
  deriveFactoryPrTitle,
  heavyBandPrMattVerificationReady,
} from "../src/cloudAgentCoder.ts";
import { taskRequestsFreshCloudAgent } from "../src/cloudAgentLedger.ts";

describe("taskRequestsFreshCloudAgent", () => {
  it("allows a new agent only on setup-blocked retries", () => {
    expect(
      taskRequestsFreshCloudAgent(
        "Fix it\n(Operator asked to retry after fixing Cloud Agent setup/billing/auth.)",
      ),
    ).toBe(true);
    expect(taskRequestsFreshCloudAgent("Fix the header")).toBe(false);
  });
});

describe("autoCreatePrOnAgentStart", () => {
  it("keeps autoCreatePR on for light or unset band", () => {
    expect(autoCreatePrOnAgentStart("light")).toBe(true);
    expect(autoCreatePrOnAgentStart(undefined)).toBe(true);
  });

  it("turns autoCreatePR off for heavy band", () => {
    expect(autoCreatePrOnAgentStart("heavy")).toBe(false);
  });
});

describe("deriveFactoryPrTitle", () => {
  it("strips ticket id prefix", () => {
    expect(
      deriveFactoryPrTitle(
        "McHardex/apod#19: Scan for tech debt in this repository. Find max 10.",
      ),
    ).toMatch(/^Scan for tech debt/);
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
