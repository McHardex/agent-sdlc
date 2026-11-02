import { describe, expect, it } from "vitest";
import {
  DEFAULT_SIGNUP_PREFS,
  isValidSignupPrefs,
  parseSignupPrefs,
  safeParseSignupPrefs,
  SignupPrefsSchema,
} from "../src/signupPrefs.ts";

describe("SignupPrefs schema", () => {
  it("accepts the human-confirmed brand blue + Sign up defaults", () => {
    const prefs = parseSignupPrefs(DEFAULT_SIGNUP_PREFS);
    expect(prefs).toEqual({
      ctaColor: "brand blue",
      ctaLabel: "Sign up",
    });
    expect(isValidSignupPrefs(DEFAULT_SIGNUP_PREFS)).toBe(true);
  });

  it("trims whitespace on valid values", () => {
    expect(
      parseSignupPrefs({
        ctaColor: "  brand blue  ",
        ctaLabel: "  Sign up  ",
      }),
    ).toEqual({
      ctaColor: "brand blue",
      ctaLabel: "Sign up",
    });
  });

  it("rejects missing fields", () => {
    expect(safeParseSignupPrefs({}).success).toBe(false);
    expect(safeParseSignupPrefs({ ctaColor: "brand blue" }).success).toBe(
      false,
    );
    expect(safeParseSignupPrefs({ ctaLabel: "Sign up" }).success).toBe(false);
  });

  it("rejects empty or whitespace-only values", () => {
    expect(
      safeParseSignupPrefs({ ctaColor: "", ctaLabel: "Sign up" }).success,
    ).toBe(false);
    expect(
      safeParseSignupPrefs({ ctaColor: "   ", ctaLabel: "Sign up" }).success,
    ).toBe(false);
    expect(
      safeParseSignupPrefs({ ctaColor: "brand blue", ctaLabel: "" }).success,
    ).toBe(false);
    expect(
      safeParseSignupPrefs({ ctaColor: "brand blue", ctaLabel: "   " })
        .success,
    ).toBe(false);
  });

  it("rejects unknown ctaColor tokens", () => {
    const result = safeParseSignupPrefs({
      ctaColor: "hot pink",
      ctaLabel: "Sign up",
    });
    expect(result.success).toBe(false);
    expect(isValidSignupPrefs({ ctaColor: "red", ctaLabel: "Sign up" })).toBe(
      false,
    );
  });

  it("rejects oversized ctaLabel", () => {
    const result = safeParseSignupPrefs({
      ctaColor: "brand blue",
      ctaLabel: "x".repeat(65),
    });
    expect(result.success).toBe(false);
  });

  it("rejects non-object / wrong-type input", () => {
    expect(safeParseSignupPrefs(null).success).toBe(false);
    expect(safeParseSignupPrefs("brand blue").success).toBe(false);
    expect(
      safeParseSignupPrefs({ ctaColor: 1, ctaLabel: "Sign up" }).success,
    ).toBe(false);
  });

  it("parseSignupPrefs throws on invalid input", () => {
    expect(() =>
      parseSignupPrefs({ ctaColor: "green", ctaLabel: "Join" }),
    ).toThrow();
  });

  it("exposes SignupPrefsSchema for compose/reuse", () => {
    expect(SignupPrefsSchema.safeParse(DEFAULT_SIGNUP_PREFS).success).toBe(
      true,
    );
  });
});
