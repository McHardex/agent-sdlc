import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readTelegramPollOffset } from "../src/telegramInbox.ts";
import { dataRoot } from "../src/workspace.ts";
import { withIsolatedData } from "./helpers.ts";

describe("readTelegramPollOffset", () => {
  it("starts at 0 when telegram-offset.json is missing", async () => {
    await withIsolatedData(async () => {
      await expect(readTelegramPollOffset()).resolves.toBe(0);
    });
  });

  it("throws on corrupt telegram-offset.json", async () => {
    await withIsolatedData(async () => {
      await mkdir(dataRoot(), { recursive: true });
      await writeFile(
        path.join(dataRoot(), "telegram-offset.json"),
        "{ corrupt",
        "utf8",
      );
      await expect(readTelegramPollOffset()).rejects.toThrow(/Corrupt JSON/);
    });
  });

  it("reads a stored offset", async () => {
    await withIsolatedData(async () => {
      await mkdir(dataRoot(), { recursive: true });
      await writeFile(
        path.join(dataRoot(), "telegram-offset.json"),
        JSON.stringify({ offset: 42 }),
        "utf8",
      );
      await expect(readTelegramPollOffset()).resolves.toBe(42);
    });
  });
});
