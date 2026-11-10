import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ReadOnlyMountError } from "@cursor/sdk";
import { managerAskLocal, managerProjectFs } from "../src/managerLlm.ts";

describe("manager project map", () => {
  it("gives the manager model the current AGENTS.md and nothing else", async () => {
    const fs = await managerProjectFs();
    const expected = await readFile(new URL("../AGENTS.md", import.meta.url), "utf8");
    expect(await fs.read("/AGENTS.md")).toBe(expected);
    expect(await fs.stat("/AGENTS.md")).toEqual({ kind: "file" });
    expect(await fs.stat("/.cursor/rules")).toEqual({ kind: "missing" });

    const paths: string[] = [];
    for await (const entry of fs.list("/")) paths.push(entry.path);
    expect(paths).toEqual(["/AGENTS.md"]);

    await expect(fs.write("/AGENTS.md", "nope")).rejects.toBeInstanceOf(
      ReadOnlyMountError,
    );
  });

  it("loads that tree as the project rule on every manager ask", async () => {
    const cwd = await mkdtemp(path.join(tmpdir(), "manager-ask-"));
    const local = managerAskLocal(cwd);
    expect(local.settingSources).toEqual(["project"]);
    expect(local.reportedWorkspacePath).toBe("/");
    expect(await (await local.fs()).read("/AGENTS.md")).toContain("## Graph");
  });
});
