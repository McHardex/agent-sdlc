import { describe, expect, it } from "vitest";
import { looksLikeStatusAsk } from "../src/factoryStatus.ts";

// buildFactoryStatusBody is exercised via processHumanReply integration paths;
// looksLikeStatusAsk gates the fast factory-status reply in handleBriefFollowUp.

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
    expect(looksLikeStatusAsk("Is anything blocking?")).toBe(true);
    expect(looksLikeStatusAsk("what's blocking us")).toBe(true);
    expect(looksLikeStatusAsk("are we stuck")).toBe(true);
    // iOS / Telegram curly apostrophe must not fall through to needs_you Q&A.
    expect(looksLikeStatusAsk("What’s running?")).toBe(true);
    expect(looksLikeStatusAsk("What’s next?")).toBe(true);
    // Spend questions are Manager-classified — not this regex fast path.
    expect(looksLikeStatusAsk("Why is the cursor spend 0?")).toBe(false);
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
