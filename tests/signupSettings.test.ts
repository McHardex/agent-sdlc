import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  createMemorySignupSettingsStore,
  DEFAULT_SIGNUP_SETTINGS,
  formatSignupSettingsLine,
  isValidSignupSettings,
  loadSignupSettings,
  parseSignupSettings,
  safeParseSignupSettings,
  saveSignupSettings,
  SIGNUP_SETTINGS_LABEL,
  SignupSettingsSchema,
  tryParseSignupSettings,
} from "../src/signupSettings.ts";
import { getActive, workspaceDir } from "../src/workspace.ts";
import { withIsolatedData } from "./helpers.ts";

describe("SignupSettings schema", () => {
  it("formats operator/factory display with ticket field labels", () => {
    expect(SIGNUP_SETTINGS_LABEL).toBe("signup settings");
    expect(formatSignupSettingsLine(DEFAULT_SIGNUP_SETTINGS)).toBe(
      "enabled=false requireEmailVerify=false defaultPlanId=—",
    );
    expect(
      formatSignupSettingsLine({
        enabled: true,
        requireEmailVerify: true,
        defaultPlanId: "pro",
      }),
    ).toBe("enabled=true requireEmailVerify=true defaultPlanId=pro");
  });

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

describe("SignupSettings read/write helper", () => {
  it("returns defaults when the store is empty", async () => {
    await withIsolatedData(async () => {
      await expect(loadSignupSettings()).resolves.toEqual(
        DEFAULT_SIGNUP_SETTINGS,
      );
    });
  });

  it("saves validated settings and loads them back", async () => {
    await withIsolatedData(async () => {
      const next = {
        enabled: true,
        requireEmailVerify: true,
        defaultPlanId: "pro",
      };
      const saved = await saveSignupSettings(next);
      expect(saved).toEqual(next);

      const { workspaceId } = await getActive();
      const file = path.join(workspaceDir(workspaceId), "signupSettings.json");
      const onDisk = JSON.parse(await readFile(file, "utf8"));
      expect(onDisk).toEqual(next);

      await expect(loadSignupSettings()).resolves.toEqual(next);
    });
  });

  it("rejects invalid writes without changing stored settings", async () => {
    await withIsolatedData(async () => {
      await saveSignupSettings(DEFAULT_SIGNUP_SETTINGS);
      await expect(
        saveSignupSettings({ enabled: true, requireEmailVerify: false }),
      ).rejects.toThrow();
      await expect(loadSignupSettings()).resolves.toEqual(
        DEFAULT_SIGNUP_SETTINGS,
      );
    });
  });

  it("falls back to defaults when the on-disk file is corrupt", async () => {
    await withIsolatedData(async () => {
      const { workspaceId } = await getActive();
      const file = path.join(workspaceDir(workspaceId), "signupSettings.json");
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, "{not-json");
      await expect(loadSignupSettings()).resolves.toEqual(
        DEFAULT_SIGNUP_SETTINGS,
      );

      await writeFile(
        file,
        JSON.stringify({ enabled: "yes", requireEmailVerify: false }),
      );
      await expect(loadSignupSettings()).resolves.toEqual(
        DEFAULT_SIGNUP_SETTINGS,
      );
    });
  });

  it("memory store mirrors load/save validation", async () => {
    const store = createMemorySignupSettingsStore();
    await expect(store.load()).resolves.toEqual(DEFAULT_SIGNUP_SETTINGS);
    await expect(
      store.save({
        enabled: true,
        requireEmailVerify: false,
        defaultPlanId: "starter",
      }),
    ).resolves.toEqual({
      enabled: true,
      requireEmailVerify: false,
      defaultPlanId: "starter",
    });
    await expect(store.save({ enabled: true })).rejects.toThrow();
    await expect(store.load()).resolves.toEqual({
      enabled: true,
      requireEmailVerify: false,
      defaultPlanId: "starter",
    });
  });
});
