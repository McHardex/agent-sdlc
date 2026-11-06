import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  listStackedPrManifests,
  loadStackedPrManifest,
} from "../src/stackedPrs.ts";
import { ensureDefaultWorkspace, workspaceDir } from "../src/workspace.ts";
import { withIsolatedData } from "./helpers.ts";

describe("stacked PR manifest safety", () => {
  it("returns null when no manifest exists for the ticket", async () => {
    await withIsolatedData(async () => {
      await expect(loadStackedPrManifest("GH-none")).resolves.toBeNull();
    });
  });

  it("throws on corrupt manifest JSON instead of returning null", async () => {
    await withIsolatedData(async () => {
      const ws = await ensureDefaultWorkspace();
      const dir = path.join(workspaceDir(ws.id), "stacked-prs");
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, "GH-1.json"), "{ bad", "utf8");
      await expect(loadStackedPrManifest("GH-1")).rejects.toThrow(
        /Corrupt JSON/,
      );
    });
  });

  it("throws on invalid manifest shape", async () => {
    await withIsolatedData(async () => {
      const ws = await ensureDefaultWorkspace();
      const dir = path.join(workspaceDir(ws.id), "stacked-prs");
      await mkdir(dir, { recursive: true });
      await writeFile(
        path.join(dir, "GH-2.json"),
        JSON.stringify({ ticketId: "GH-2" }),
        "utf8",
      );
      await expect(loadStackedPrManifest("GH-2")).rejects.toThrow(
        /Corrupt stacked-PR manifest/,
      );
    });
  });

  it("fail-closed when listing stacks and one manifest is corrupt", async () => {
    await withIsolatedData(async () => {
      const ws = await ensureDefaultWorkspace();
      const dir = path.join(workspaceDir(ws.id), "stacked-prs");
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, "good.json"), "{ broken", "utf8");
      await expect(listStackedPrManifests()).rejects.toThrow(/Corrupt JSON/);
    });
  });
});
