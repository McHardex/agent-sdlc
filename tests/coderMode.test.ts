import { describe, expect, it } from "vitest";
import {
  coderModeFromHumanAnswer,
  DEFAULT_MODE_QUESTION,
  extractTicketFromAsk,
  formatModeAsk,
  humanAnsweredCoderMode,
  isModeAsk,
} from "../src/coderMode.ts";
import { needsYouChoices } from "../src/needsYouChoices.ts";

describe("coderMode helpers", () => {
  it("preserves the full ticket under Ticket:", () => {
    const ticket = [
      "GH-99: ## Task",
      "Rewrite the operator empty-state copy.",
      "Keep tone calm.",
    ].join("\n");
    const ask = formatModeAsk(DEFAULT_MODE_QUESTION, ticket);
    expect(isModeAsk(ask)).toBe(true);
    expect(ask).toContain("## Mode");
    expect(extractTicketFromAsk(ask)).toBe(ticket);
  });

  it("maps Implement / Plan human answers", () => {
    expect(
      coderModeFromHumanAnswer(
        ["## Human answer", "Implement"].join("\n"),
      ),
    ).toBe("agent");
    expect(
      coderModeFromHumanAnswer(["## Human answer", "Plan first"].join("\n")),
    ).toBe("plan");
    expect(coderModeFromHumanAnswer("Implement")).toBe("agent");
    expect(coderModeFromHumanAnswer("Clear")).toBeNull();
    // Ticket bodies that merely mention "implement" must not count as answers.
    expect(
      coderModeFromHumanAnswer(
        "Add a note that the operator picked implement mode.",
      ),
    ).toBeNull();
    expect(
      humanAnsweredCoderMode(
        [
          DEFAULT_MODE_QUESTION,
          "",
          "## Human answer",
          "Implement",
        ].join("\n"),
      ),
    ).toBe(true);
  });

  it("offers Implement / Plan first buttons for mode asks", () => {
    const ask = formatModeAsk(DEFAULT_MODE_QUESTION, "Fix a typo in README");
    expect(needsYouChoices(ask).map((c) => c.label)).toEqual([
      "Implement",
      "Plan first",
      "Skip",
    ]);
  });
});
