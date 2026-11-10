import { describe, expect, it } from "vitest";
import {
  buttonLabel,
  needsYouChoices,
  optionLabelsFromDetail,
} from "../src/needsYouChoices.ts";
import {
  choiceKeyboardRows,
  decodeChoiceCallback,
  encodeChoiceCallback,
} from "../src/telegramNotifier.ts";

describe("needsYouChoices", () => {
  it("extracts A/B options and adds Skip this", () => {
    expect(
      optionLabelsFromDetail(
        "Which button color should we use on the checkout CTA — blue or green?",
      ),
    ).toEqual(["blue", "green"]);

    const choices = needsYouChoices(
      "Which button color should we use — blue or green?",
    );
    expect(choices.map((c) => c.label)).toEqual([
      "blue",
      "green",
      "Skip this",
    ]);
    expect(choices.at(-1)?.kind).toBe("dismiss");
    expect(choices.some((c) => c.kind === "type_more")).toBe(false);
  });

  it("extracts three-way comma-or lists", () => {
    expect(
      optionLabelsFromDetail(
        "Which CTA label — Buy now, Purchase, or Get started?",
      ),
    ).toEqual(["Buy now", "Purchase", "Get started"]);
  });

  it("extracts vs pairs used in review asks", () => {
    expect(
      optionLabelsFromDetail(
        "Should the empty-state tone be formal vs casual?",
      ),
    ).toEqual(["formal", "casual"]);
  });

  it("recognizes Implement/Plan mode asks", () => {
    expect(
      optionLabelsFromDetail(
        "Should we Implement now or Plan first?",
      ),
    ).toEqual(["Implement", "Plan"]);
  });

  it("offers only Skip this when there is no real choice", () => {
    const choices = needsYouChoices(
      "Each ticket can be capped but does this also solve the root problem of an agent becoming unusable?",
    );
    expect(choices.map((c) => c.label)).toEqual(["Skip this"]);
  });

  it("drops a label that would be cut off on the key", () => {
    expect(buttonLabel("Yes — keep the cap and also investigate the root cause")).toBe(
      null,
    );
    expect(buttonLabel("Fix the root cause")).toBe("Fix the root cause");
  });
});

describe("Telegram choice callbacks", () => {
  it("round-trips answer, type_more, and dismiss under 64 bytes", () => {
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

    const typeMore = encodeChoiceCallback("GH-9", {
      label: "Type instead…",
      value: "type",
      kind: "type_more",
    });
    expect(decodeChoiceCallback(typeMore)?.kind).toBe("type_more");

    const skip = encodeChoiceCallback("GH-9", {
      label: "Skip",
      value: "skip",
      kind: "dismiss",
    });
    expect(decodeChoiceCallback(skip)?.kind).toBe("dismiss");

    const focus = encodeChoiceCallback("desk", {
      label: "GH-30",
      value: "GH-30",
      kind: "focus",
    });
    expect(decodeChoiceCallback(focus)).toEqual({
      kind: "focus",
      ticketId: "GH-30",
      value: "GH-30",
    });
  });

  it("lays out answers on one row and controls on another", () => {
    const rows = choiceKeyboardRows(
      "GH-1",
      needsYouChoices("blue or green?"),
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]!.map((b) => b.text)).toEqual(["blue", "green"]);
    expect(rows[1]!.map((b) => b.text)).toEqual(["Skip this"]);
  });

  it("puts three answers on their own rows", () => {
    const rows = choiceKeyboardRows(
      "GH-1",
      needsYouChoices("Which CTA label — Buy now, Purchase, or Get started?"),
    );
    expect(rows.slice(0, 3).map((row) => row.map((b) => b.text))).toEqual([
      ["Buy now"],
      ["Purchase"],
      ["Get started"],
    ]);
  });
});
