import { describe, expect, it } from "vitest";
import {
  DEFAULT_SIGNUP_SETTINGS,
  getSignupSettings,
  parseSignupSettings,
  setSignupSettings,
  tryParseSignupSettings,
} from "../src/signupSettings.ts";
import { withIsolatedData } from "./helpers.ts";

describe("signupSettings", () => {
  it("parses a valid model and rejects junk", () => {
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
    expect(tryParseSignupSettings({ enabled: "yes" })).toBeNull();
    expect(() => parseSignupSettings({ enabled: 1 })).toThrow();
  });

  it("defaults when nothing is stored, then round-trips writes", async () => {
    await withIsolatedData(async () => {
      expect(await getSignupSettings()).toEqual(DEFAULT_SIGNUP_SETTINGS);

      const saved = await setSignupSettings({
        enabled: true,
        requireEmailVerify: false,
        defaultPlanId: "starter",
      });
      expect(saved.enabled).toBe(true);
      expect(await getSignupSettings()).toEqual({
        enabled: true,
        requireEmailVerify: false,
        defaultPlanId: "starter",
      });
    });
  });

  it("rejects invalid writes without changing stored defaults", async () => {
    await withIsolatedData(async () => {
      await expect(
        setSignupSettings({ enabled: true }),
      ).rejects.toThrow();
      expect(await getSignupSettings()).toEqual(DEFAULT_SIGNUP_SETTINGS);
    });
  });
});
