import { describe, expect, it } from "vitest";
import {
  DEFAULT_SIGNUP_SETTINGS,
  SignupSettingsSchema,
  type SignupSettings,
} from "../src/signupSettings.ts";

describe("SignupSettings contract", () => {
  it("exports the agreed field set on the default document", () => {
    const settings: SignupSettings = DEFAULT_SIGNUP_SETTINGS;
    expect(Object.keys(settings).sort()).toEqual(
      ["defaultPlanId", "enabled", "requireEmailVerify"].sort(),
    );
    expect(settings).toEqual({
      enabled: false,
      requireEmailVerify: false,
      defaultPlanId: "",
    });
  });

  it("schema accepts a valid persist shape", () => {
    const parsed = SignupSettingsSchema.parse({
      enabled: true,
      requireEmailVerify: true,
      defaultPlanId: "pro",
    });
    expect(parsed).toEqual({
      enabled: true,
      requireEmailVerify: true,
      defaultPlanId: "pro",
    });
  });

  it("schema rejects incomplete or wrong-typed shapes", () => {
    expect(SignupSettingsSchema.safeParse({}).success).toBe(false);
    expect(
      SignupSettingsSchema.safeParse({
        enabled: "yes",
        requireEmailVerify: false,
        defaultPlanId: "pro",
      }).success,
    ).toBe(false);
  });
});
