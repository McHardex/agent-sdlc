import { describe, expect, it } from "vitest";
import {
  DEFAULT_SIGNUP_SETTINGS,
  isValidSignupSettings,
  parseSignupSettings,
  safeParseSignupSettings,
  SignupSettingsSchema,
} from "../src/signupSettings.ts";

describe("SignupSettings schema", () => {
  it("accepts the stress defaults", () => {
    const settings = parseSignupSettings(DEFAULT_SIGNUP_SETTINGS);
    expect(settings).toEqual({
      enabled: false,
      requireEmailVerify: true,
      defaultPlanId: "free",
    });
    expect(isValidSignupSettings(DEFAULT_SIGNUP_SETTINGS)).toBe(true);
  });

  it("trims whitespace on defaultPlanId", () => {
    expect(
      parseSignupSettings({
        enabled: true,
        requireEmailVerify: false,
        defaultPlanId: "  pro  ",
      }),
    ).toEqual({
      enabled: true,
      requireEmailVerify: false,
      defaultPlanId: "pro",
    });
  });

  it("rejects missing fields", () => {
    expect(safeParseSignupSettings({}).success).toBe(false);
    expect(
      safeParseSignupSettings({
        enabled: true,
        requireEmailVerify: true,
      }).success,
    ).toBe(false);
    expect(
      safeParseSignupSettings({
        enabled: true,
        defaultPlanId: "free",
      }).success,
    ).toBe(false);
  });

  it("rejects empty or whitespace-only defaultPlanId", () => {
    expect(
      safeParseSignupSettings({
        enabled: true,
        requireEmailVerify: true,
        defaultPlanId: "",
      }).success,
    ).toBe(false);
    expect(
      safeParseSignupSettings({
        enabled: true,
        requireEmailVerify: true,
        defaultPlanId: "   ",
      }).success,
    ).toBe(false);
  });

  it("rejects oversized defaultPlanId", () => {
    const result = safeParseSignupSettings({
      enabled: true,
      requireEmailVerify: true,
      defaultPlanId: "x".repeat(129),
    });
    expect(result.success).toBe(false);
  });

  it("rejects non-object / wrong-type input", () => {
    expect(safeParseSignupSettings(null).success).toBe(false);
    expect(safeParseSignupSettings("free").success).toBe(false);
    expect(
      safeParseSignupSettings({
        enabled: "yes",
        requireEmailVerify: true,
        defaultPlanId: "free",
      }).success,
    ).toBe(false);
    expect(
      safeParseSignupSettings({
        enabled: true,
        requireEmailVerify: 1,
        defaultPlanId: "free",
      }).success,
    ).toBe(false);
  });

  it("parseSignupSettings throws on invalid input", () => {
    expect(() =>
      parseSignupSettings({
        enabled: true,
        requireEmailVerify: true,
        defaultPlanId: "",
      }),
    ).toThrow();
  });

  it("exposes SignupSettingsSchema for compose/reuse", () => {
    expect(
      SignupSettingsSchema.safeParse(DEFAULT_SIGNUP_SETTINGS).success,
    ).toBe(true);
  });
});
