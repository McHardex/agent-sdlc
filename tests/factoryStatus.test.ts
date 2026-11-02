import { describe, expect, it } from "vitest";
import {
  buildFactoryStatusBody,
  looksLikeStatusAsk,
} from "../src/factoryStatus.ts";
import {
  DEFAULT_SIGNUP_SETTINGS,
  formatSignupSettingsLine,
  saveSignupSettings,
  SIGNUP_SETTINGS_LABEL,
} from "../src/signupSettings.ts";
import { memoryStub, withIsolatedData } from "./helpers.ts";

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

describe("factory status signup settings line", () => {
  it("includes current signup settings from the helper", async () => {
    await withIsolatedData(async () => {
      await saveSignupSettings({
        enabled: true,
        requireEmailVerify: false,
        defaultPlanId: "starter",
      });
      const { body } = await buildFactoryStatusBody(memoryStub());
      expect(body).toContain(SIGNUP_SETTINGS_LABEL);
      expect(body).toContain(
        formatSignupSettingsLine({
          enabled: true,
          requireEmailVerify: false,
          defaultPlanId: "starter",
        }),
      );
    });
  });

  it("falls back to defaults when unset", async () => {
    await withIsolatedData(async () => {
      const { body } = await buildFactoryStatusBody(memoryStub());
      expect(body).toContain(formatSignupSettingsLine(DEFAULT_SIGNUP_SETTINGS));
    });
  });
});
