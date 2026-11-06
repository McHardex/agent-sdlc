import { writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { memory } from "../src/memory.ts";
import {
  ensureDefaultWorkspace,
  workspaceJobsPath,
} from "../src/workspace.ts";
import { withIsolatedData } from "./helpers.ts";

describe("memory jobs.json safety", () => {
  it(
    "throws on corrupt jobs.json instead of returning []",
    async () => {
      await withIsolatedData(async () => {
        const ws = await ensureDefaultWorkspace();
        await writeFile(workspaceJobsPath(ws.id), "[ broken", "utf8");
        await expect(memory.listJobs()).rejects.toThrow(/Corrupt jobs log/);
      });
    },
    15_000,
  );
});
