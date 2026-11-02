import { describe, expect, it } from "vitest";
import { readFile, writeFile } from "node:fs/promises";
import {
  DEFAULT_SIGNUP_SETTINGS,
  parseSignupSettings,
} from "../src/signupSettings.ts";
import {
  getSignupSettings,
  loadSignupSettings,
  saveSignupSettings,
  setSignupSettings,
  signupSettingsPath,
} from "../src/signupSettingsStore.ts";
import { withIsolatedData } from "./helpers.ts";

describe("signupSettingsStore", () => {
  it("returns defaults when the store file is missing", async () => {
    await withIsolatedData(async () => {
      const settings = await loadSignupSettings();
      expect(settings).toEqual(DEFAULT_SIGNUP_SETTINGS);
      expect(await getSignupSettings()).toEqual(DEFAULT_SIGNUP_SETTINGS);
    });
  });

  it("round-trips valid settings through save and load", async () => {
    await withIsolatedData(async () => {
      const next = {
        enabled: true,
        requireEmailVerify: false,
        defaultPlanId: "pro",
      };
      const saved = await saveSignupSettings(next);
      expect(saved).toEqual(next);

      const loaded = await loadSignupSettings();
      expect(loaded).toEqual(next);

      const raw = JSON.parse(await readFile(signupSettingsPath(), "utf8"));
      expect(parseSignupSettings(raw)).toEqual(next);
    });
  });

  it("trims defaultPlanId on write", async () => {
    await withIsolatedData(async () => {
      const saved = await setSignupSettings({
        enabled: false,
        requireEmailVerify: true,
        defaultPlanId: "  starter  ",
      });
      expect(saved.defaultPlanId).toBe("starter");
      expect(await getSignupSettings()).toEqual(saved);
    });
  });

  it("rejects invalid data on write and leaves store unchanged", async () => {
    await withIsolatedData(async () => {
      await saveSignupSettings(DEFAULT_SIGNUP_SETTINGS);

      await expect(
        saveSignupSettings({
          enabled: true,
          requireEmailVerify: true,
          defaultPlanId: "",
        }),
      ).rejects.toThrow();

      await expect(
        setSignupSettings({
          enabled: "yes",
          requireEmailVerify: true,
          defaultPlanId: "free",
        }),
      ).rejects.toThrow();

      expect(await loadSignupSettings()).toEqual(DEFAULT_SIGNUP_SETTINGS);
    });
  });

  it("rejects a corrupt on-disk file on read", async () => {
    await withIsolatedData(async () => {
      await writeFile(signupSettingsPath(), "{not-json", "utf8");
      await expect(loadSignupSettings()).rejects.toThrow(/not valid JSON/i);
    });
  });

  it("rejects an on-disk file that fails model validation", async () => {
    await withIsolatedData(async () => {
      await writeFile(
        signupSettingsPath(),
        JSON.stringify({ enabled: true, requireEmailVerify: true }),
        "utf8",
      );
      await expect(loadSignupSettings()).rejects.toThrow();
    });
  });
});
