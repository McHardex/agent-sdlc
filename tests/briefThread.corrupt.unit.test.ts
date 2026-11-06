import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadBriefThread } from "../src/briefThread.ts";
import {
  ensureDefaultWorkspace,
  workspaceDir,
} from "../src/workspace.ts";
import { withIsolatedData } from "./helpers.ts";

describe("briefThread JSON safety", () => {
  it("throws on corrupt briefThread.json", async () => {
    await withIsolatedData(async () => {
      const ws = await ensureDefaultWorkspace();
      const dir = workspaceDir(ws.id);
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, "briefThread.json"), "[ broken", "utf8");
      await expect(loadBriefThread()).rejects.toThrow(/Corrupt JSON/);
    });
  });
});
