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
  it("preserves the full ticket under Ticket: including ## Acceptance", () => {
    const ticket = [
      "GH-99: ## Task",
      "Rewrite the operator empty-state copy.",
      "Keep tone calm.",
      "",
      "## Acceptance",
      "- Copy feels calm",
      "- Fixes #99",
    ].join("\n");
    const ask = formatModeAsk(DEFAULT_MODE_QUESTION, ticket);
    expect(isModeAsk(ask)).toBe(true);
    expect(ask).toContain("## Mode");
    expect(DEFAULT_MODE_QUESTION.toLowerCase()).toMatch(/plan first|just code/);
    expect(extractTicketFromAsk(ask)).toBe(ticket);
    expect(extractTicketFromAsk(ask)).toContain("## Acceptance");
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

  it("offers Implement / Plan first buttons for mode asks only", () => {
    const ask = formatModeAsk(DEFAULT_MODE_QUESTION, "Fix a typo in README");
    expect(needsYouChoices(ask).map((c) => c.label)).toEqual([
      "Implement",
      "Plan first",
      "Type instead…",
      "Skip",
    ]);
    // Ticket body mentioning "implement now" must not steal grill options.
    const grillish = [
      "## Grill",
      "Which color — blue or green?",
      "",
      "Ticket:",
      "Ship CTA; docs say implement now if unsure.",
    ].join("\n");
    expect(needsYouChoices(grillish).map((c) => c.label)).toEqual([
      "blue",
      "green",
      "Type instead…",
      "Skip",
    ]);
  });
});
