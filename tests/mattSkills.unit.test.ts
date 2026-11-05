import { describe, expect, it } from "vitest";
import {
  currentGrillRound,
  formatGrillRoundAsk,
} from "../src/mattGrilling.ts";
import {
  shouldSkipWayfinder,
  wayfinderSettledMarker,
} from "../src/mattWayfinder.ts";
import { skillPlaybookOrEmpty, FACTORY_SKILL_IDS } from "../src/skillPlaybooks.ts";

describe("matt skills helpers", () => {
  it("loads grilling playbook from disk", () => {
    const body = skillPlaybookOrEmpty("grilling");
    expect(body).toMatch(/frontier/i);
  });

  it("loads matt-pocock-code-review playbook", () => {
    const body = skillPlaybookOrEmpty("matt-pocock-code-review");
    expect(body).toMatch(/Standards/i);
    expect(body).toMatch(/Spec/i);
  });

  it("tracks factory skill ids", () => {
    expect(FACTORY_SKILL_IDS).toContain("matt-pocock-code-review");
    expect(FACTORY_SKILL_IDS).not.toContain("archpresent");
  });

  it("formats grill round asks", () => {
    const md = formatGrillRoundAsk({
      round: 2,
      roundMarkdown: "❓ **Q1** - **Color**: Blue or green?\n\n➡️ Blue",
      ticketPreview: "Add CTA",
    });
    expect(md).toMatch(/## Grill round 2/);
    expect(md).toMatch(/Q1/);
  });

  it("parses current grill round", () => {
    expect(currentGrillRound("## Grill round 1\n\nhi\n## Grill round 3")).toBe(
      3,
    );
  });

  it("skips wayfinder when settled", () => {
    expect(shouldSkipWayfinder("foo\n## Wayfinder settled\n")).toBe(true);
    expect(shouldSkipWayfinder("no marker")).toBe(false);
    expect(wayfinderSettledMarker()).toMatch(/Wayfinder settled/);
  });
});
