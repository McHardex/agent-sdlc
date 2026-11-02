import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  createMemorySignupPrefsStore,
  DEFAULT_SIGNUP_PREFS,
  isValidSignupPrefs,
  loadSignupPrefs,
  parseSignupPrefs,
  safeParseSignupPrefs,
  saveSignupPrefs,
  SignupPrefsSchema,
  signupCtaColorClass,
} from "../src/signupPrefs.ts";
import { getActive, workspaceDir } from "../src/workspace.ts";
import { withIsolatedData } from "./helpers.ts";

describe("SignupPrefs schema", () => {
  it("maps brand blue to the operator signup CTA class", () => {
    expect(signupCtaColorClass("brand blue")).toBe("brand-blue");
  });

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

describe("SignupPrefs read/write helper", () => {
  it("returns defaults when the store is empty", async () => {
    await withIsolatedData(async () => {
      await expect(loadSignupPrefs()).resolves.toEqual(DEFAULT_SIGNUP_PREFS);
    });
  });

  it("saves validated prefs and loads them back", async () => {
    await withIsolatedData(async () => {
      const saved = await saveSignupPrefs({
        ctaColor: "  brand blue  ",
        ctaLabel: "  Sign up  ",
      });
      expect(saved).toEqual(DEFAULT_SIGNUP_PREFS);

      const { workspaceId } = await getActive();
      const file = path.join(workspaceDir(workspaceId), "signupPrefs.json");
      const onDisk = JSON.parse(await readFile(file, "utf8"));
      expect(onDisk).toEqual(DEFAULT_SIGNUP_PREFS);

      await expect(loadSignupPrefs()).resolves.toEqual(DEFAULT_SIGNUP_PREFS);
    });
  });

  it("rejects invalid writes without changing stored prefs", async () => {
    await withIsolatedData(async () => {
      await saveSignupPrefs(DEFAULT_SIGNUP_PREFS);
      await expect(
        saveSignupPrefs({ ctaColor: "hot pink", ctaLabel: "Sign up" }),
      ).rejects.toThrow();
      await expect(loadSignupPrefs()).resolves.toEqual(DEFAULT_SIGNUP_PREFS);
    });
  });

  it("falls back to defaults when the on-disk file is corrupt", async () => {
    await withIsolatedData(async () => {
      const { workspaceId } = await getActive();
      const file = path.join(workspaceDir(workspaceId), "signupPrefs.json");
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, "{not-json");
      await expect(loadSignupPrefs()).resolves.toEqual(DEFAULT_SIGNUP_PREFS);

      await writeFile(
        file,
        JSON.stringify({ ctaColor: "red", ctaLabel: "Join" }),
      );
      await expect(loadSignupPrefs()).resolves.toEqual(DEFAULT_SIGNUP_PREFS);
    });
  });

  it("memory store mirrors load/save validation", async () => {
    const store = createMemorySignupPrefsStore();
    await expect(store.load()).resolves.toEqual(DEFAULT_SIGNUP_PREFS);
    await expect(
      store.save({ ctaColor: "brand blue", ctaLabel: "Sign up" }),
    ).resolves.toEqual(DEFAULT_SIGNUP_PREFS);
    await expect(
      store.save({ ctaColor: "green", ctaLabel: "Join" }),
    ).rejects.toThrow();
    await expect(store.load()).resolves.toEqual(DEFAULT_SIGNUP_PREFS);
  });
});
