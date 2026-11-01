import { describe, expect, it } from "vitest";
import {
  needsYouChoices,
  optionLabelsFromDetail,
} from "../src/needsYouChoices.ts";
import {
  decodeChoiceCallback,
  encodeChoiceCallback,
} from "../src/telegramNotifier.ts";

describe("needsYouChoices", () => {
  it("extracts A/B options and always adds Skip", () => {
    expect(
      optionLabelsFromDetail(
        "Which button color should we use on the checkout CTA — blue or green?",
      ),
    ).toEqual(["blue", "green"]);

    const choices = needsYouChoices(
      "Which button color should we use — blue or green?",
    );
    expect(choices.map((c) => c.label)).toEqual(["blue", "green", "Skip"]);
    expect(choices.at(-1)?.kind).toBe("dismiss");
  });

  it("falls back to Skip-only when no options are obvious", () => {
    const choices = needsYouChoices("Need your call on the redesign scope.");
    expect(choices).toEqual([
      { label: "Skip", value: "skip", kind: "dismiss" },
    ]);
  });
});

describe("Telegram choice callbacks", () => {
  it("round-trips answer and dismiss payloads under 64 bytes", () => {
    const answer = encodeChoiceCallback("SIM-TELEGRAM", {
      label: "green",
      value: "green",
      kind: "answer",
    });
    expect(Buffer.byteLength(answer, "utf8")).toBeLessThanOrEqual(64);
    expect(decodeChoiceCallback(answer)).toEqual({
      kind: "answer",
      ticketId: "SIM-TELEGRAM",
      value: "green",
    });

    const skip = encodeChoiceCallback("GH-9", {
      label: "Skip",
      value: "skip",
      kind: "dismiss",
    });
    expect(decodeChoiceCallback(skip)?.kind).toBe("dismiss");
  });
});
