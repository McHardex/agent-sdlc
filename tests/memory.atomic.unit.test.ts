import { readdir } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { memory } from "../src/memory.ts";
import {
  ensureDefaultWorkspace,
  workspaceJobsPath,
} from "../src/workspace.ts";
import { withIsolatedData } from "./helpers.ts";

describe("memory jobs.json atomic write", () => {
  it("writes jobs.json without leaving pid tmp files", async () => {
    await withIsolatedData(async () => {
      const ws = await ensureDefaultWorkspace();
      const file = workspaceJobsPath(ws.id);
      await memory.saveJob({
        eventId: "atomic-test",
        status: "queued",
        detail: "hello",
        createdAt: new Date().toISOString(),
      });
      const dir = path.dirname(file);
      const names = await readdir(dir);
      expect(names.filter((n) => n.includes(".tmp"))).toEqual([]);
      expect(names).toContain("jobs.json");
    });
  });
});
