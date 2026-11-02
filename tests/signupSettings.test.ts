import { describe, expect, it } from "vitest";
import {
  DEFAULT_SIGNUP_SETTINGS,
  isValidSignupSettings,
  parseSignupSettings,
  safeParseSignupSettings,
  SignupSettingsSchema,
  tryParseSignupSettings,
} from "../src/signupSettings.ts";

describe("SignupSettings schema", () => {
  it("accepts the default persistence shape", () => {
    const settings = parseSignupSettings(DEFAULT_SIGNUP_SETTINGS);
    expect(settings).toEqual({
      enabled: false,
      requireEmailVerify: false,
      defaultPlanId: "",
    });
    expect(isValidSignupSettings(DEFAULT_SIGNUP_SETTINGS)).toBe(true);
  });

  it("accepts a fully populated model", () => {
    expect(
      parseSignupSettings({
        enabled: true,
        requireEmailVerify: true,
        defaultPlanId: "pro",
      }),
    ).toEqual({
      enabled: true,
      requireEmailVerify: true,
      defaultPlanId: "pro",
    });
  });

  it("rejects missing fields", () => {
    expect(safeParseSignupSettings({}).success).toBe(false);
    expect(
      safeParseSignupSettings({ enabled: true, requireEmailVerify: false })
        .success,
    ).toBe(false);
    expect(
      safeParseSignupSettings({
        enabled: true,
        defaultPlanId: "starter",
      }).success,
    ).toBe(false);
  });

  it("rejects wrong types", () => {
    expect(tryParseSignupSettings({ enabled: "yes" })).toBeNull();
    expect(
      safeParseSignupSettings({
        enabled: 1,
        requireEmailVerify: false,
        defaultPlanId: "pro",
      }).success,
    ).toBe(false);
    expect(
      safeParseSignupSettings({
        enabled: true,
        requireEmailVerify: false,
        defaultPlanId: 42,
      }).success,
    ).toBe(false);
    expect(safeParseSignupSettings(null).success).toBe(false);
    expect(safeParseSignupSettings("pro").success).toBe(false);
  });

  it("parseSignupSettings throws on invalid input", () => {
    expect(() => parseSignupSettings({ enabled: true })).toThrow();
  });

  it("exposes SignupSettingsSchema for compose/reuse", () => {
    expect(
      SignupSettingsSchema.safeParse(DEFAULT_SIGNUP_SETTINGS).success,
    ).toBe(true);
  });
});
