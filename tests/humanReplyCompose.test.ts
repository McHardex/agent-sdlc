import { describe, expect, it } from "vitest";
import {
  appendThreadTurn,
  composeHumanQuestionReply,
  composeStillNeedsYouReply,
  decisionOnly,
} from "../src/humanReplyCompose.ts";

describe("humanReplyCompose", () => {
  it("keeps the decision separate from the thread", () => {
    const detail = appendThreadTurn(
      "blue or green?",
      "What is the CTA label?",
      "I don’t have that yet.",
    );
    expect(decisionOnly(detail)).toBe("blue or green?");
    expect(detail).toContain("## Thread");
    expect(detail).toContain("Human: What is the CTA label?");
  });

  it("does not use the human question as the manager ask", () => {
    const reply = composeHumanQuestionReply({
      humanText: "What is the label on the CTA?",
      detail: "Which button color — blue or green?",
    });
    expect(reply).toContain("You asked: What is the label on the CTA?");
    expect(reply).toContain("blue or green");
    expect(reply).toMatch(/don’t invent|don't invent/i);

    const unclear = composeStillNeedsYouReply("Ship the redesign?");
    expect(unclear).toContain("Ship the redesign?");
    expect(unclear).not.toContain("You asked:");
  });
});
