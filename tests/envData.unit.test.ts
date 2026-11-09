import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { migrateFlatDataIntoEnv } from "../src/envData.ts";
import { runtimeEnv } from "../src/workspacePaths.ts";

describe("dev and production data", () => {
  const saved = {
    env: process.env.AGENT_SDLC_ENV,
    inngest: process.env.INNGEST_DEV,
  };
  afterEach(() => {
    if (saved.env === undefined) delete process.env.AGENT_SDLC_ENV;
    else process.env.AGENT_SDLC_ENV = saved.env;
    if (saved.inngest === undefined) delete process.env.INNGEST_DEV;
    else process.env.INNGEST_DEV = saved.inngest;
  });

  it("treats INNGEST_DEV as dev and a deploy without it as production", () => {
    delete process.env.AGENT_SDLC_ENV;
    process.env.INNGEST_DEV = "1";
    expect(runtimeEnv()).toBe("dev");
    delete process.env.INNGEST_DEV;
    expect(runtimeEnv()).toBe("production");
    process.env.AGENT_SDLC_ENV = "production";
    process.env.INNGEST_DEV = "1";
    expect(runtimeEnv()).toBe("production");
  });

  it("moves the shared folder into one environment and leaves the other empty", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "env-data-"));
    const legacy = path.join(root, ".data");
    await mkdir(path.join(legacy, "workspaces", "abc"), { recursive: true });
    await writeFile(path.join(legacy, "active.json"), '{"workspaceId":"abc"}');
    await writeFile(
      path.join(legacy, "workspaces", "abc", "jobs.json"),
      '[{"ticketId":"GH-1"}]',
    );

    const dev = path.join(legacy, "dev");
    const prod = path.join(legacy, "production");
    expect(await migrateFlatDataIntoEnv({ legacyDir: legacy, targetDir: dev })).toBe(
      "moved",
    );
    expect(await migrateFlatDataIntoEnv({ legacyDir: legacy, targetDir: prod })).toBe(
      "skipped",
    );

    const { readFile, access } = await import("node:fs/promises");
    expect(JSON.parse(await readFile(path.join(dev, "active.json"), "utf8")).workspaceId).toBe(
      "abc",
    );
    await expect(access(path.join(prod, "active.json"))).rejects.toThrow();
    await expect(access(path.join(legacy, "active.json"))).rejects.toThrow();
  });
});
