import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  readJsonEnvelopeOrEmpty,
  readJsonFileOrNull,
} from "../src/jsonFile.ts";

describe("readJsonFileOrNull", () => {
  it("returns null when the file is missing", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "json-file-"));
    const file = path.join(dir, "missing.json");
    await expect(readJsonFileOrNull(file)).resolves.toBeNull();
  });

  it("throws on corrupt JSON", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "json-file-"));
    const file = path.join(dir, "bad.json");
    await writeFile(file, "{ broken", "utf8");
    await expect(readJsonFileOrNull(file)).rejects.toThrow(/Corrupt JSON/);
  });
});

describe("readJsonEnvelopeOrEmpty", () => {
  it("returns [] when the envelope file is missing", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "json-env-"));
    const file = path.join(dir, "envelope.json");
    await expect(
      readJsonEnvelopeOrEmpty<string>(file, "ids", {
        logTag: "test",
        corruptError: "Corrupt test envelope",
      }),
    ).resolves.toEqual([]);
  });

  it("throws on corrupt envelope JSON", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "json-env-"));
    const file = path.join(dir, "envelope.json");
    await writeFile(file, "not-json", "utf8");
    await expect(
      readJsonEnvelopeOrEmpty<string>(file, "ids", {
        logTag: "test",
        corruptError: "Corrupt test envelope",
      }),
    ).rejects.toThrow(/Corrupt test envelope/);
  });
});
