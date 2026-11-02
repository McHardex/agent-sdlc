import { describe, expect, it } from "vitest";
import { looksLikeStatusAsk } from "../src/factoryStatus.ts";

describe("looksLikeStatusAsk", () => {
  it("matches common operator status questions", () => {
    expect(looksLikeStatusAsk("what's next?")).toBe(true);
    expect(looksLikeStatusAsk("What is running")).toBe(true);
    expect(looksLikeStatusAsk("Anything running now?")).toBe(true);
    expect(looksLikeStatusAsk("Ok by the way, what's currently running")).toBe(
      true,
    );
    expect(looksLikeStatusAsk("So nothing is running?")).toBe(true);
    expect(looksLikeStatusAsk("any update?")).toBe(true);
    expect(looksLikeStatusAsk("status")).toBe(true);
    expect(looksLikeStatusAsk("Still running?")).toBe(true);
  });

  it("does not treat product answers as status", () => {
    expect(looksLikeStatusAsk("Buy now")).toBe(false);
    expect(looksLikeStatusAsk("use casual tone")).toBe(false);
    expect(looksLikeStatusAsk("rename the button label")).toBe(false);
    expect(looksLikeStatusAsk("Why call that? Why is it trying to merge?")).toBe(
      false,
    );
  });
});
