import { describe, expect, it } from "vitest";
import {
  formatSignupPrefsLine,
  getSignupPrefs,
  parseSignupPrefsFromHumanAnswer,
  setSignupPrefs,
} from "../src/signupPrefs.ts";
import { withIsolatedData } from "./helpers.ts";

describe("parseSignupPrefsFromHumanAnswer", () => {
  it("maps blue to brand_blue", () => {
    expect(parseSignupPrefsFromHumanAnswer("blue")).toEqual({
      ctaColor: "brand_blue",
    });
  });

  it("maps green to brand_green", () => {
    expect(parseSignupPrefsFromHumanAnswer("Use brand green")).toEqual({
      ctaColor: "brand_green",
    });
  });

  it("captures an explicit label", () => {
    expect(parseSignupPrefsFromHumanAnswer('blue, label "Continue"')).toEqual({
      ctaColor: "brand_blue",
      ctaLabel: "Continue",
    });
  });
});

describe("signup prefs persistence", () => {
  it("round-trips through the workspace file", async () => {
    await withIsolatedData(async () => {
      await setSignupPrefs({ ctaColor: "brand_blue" });
      expect(await getSignupPrefs()).toEqual({ ctaColor: "brand_blue" });
      expect(formatSignupPrefsLine({ ctaColor: "brand_blue" })).toBe(
        "Signup CTA: brand blue",
      );
    });
  });
});
