import { describe, expect, it } from "vitest";
import { deriveAcceptanceCriteria } from "../src/acceptance.ts";

describe("deriveAcceptanceCriteria", () => {
  it("reads ## Done when bullets without checkboxes", () => {
    const task = [
      "## Done when",
      "",
      "- Each soldier image has one id.",
      "- The clock runs from 02:00 to 00:00.",
    ].join("\n");
    const criteria = deriveAcceptanceCriteria(task);
    expect(criteria).toEqual([
      "Each soldier image has one id.",
      "The clock runs from 02:00 to 00:00.",
    ]);
  });

  it("prefers explicit checkboxes over Done when", () => {
    const task = [
      "## Done when",
      "- Plain bullet",
      "",
      "- [ ] Checked item",
    ].join("\n");
    expect(deriveAcceptanceCriteria(task)).toEqual(["Checked item"]);
  });
});
