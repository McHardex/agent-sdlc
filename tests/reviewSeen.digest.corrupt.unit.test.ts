import { writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { listPendingDigests } from "../src/digest.ts";
import { listSeenReviewCommentIds } from "../src/reviewSeen.ts";
import {
  ensureDefaultWorkspace,
  workspaceDir,
} from "../src/workspace.ts";
import { withIsolatedData } from "./helpers.ts";

describe("reviewSeen corrupt file safety", () => {
  it("throws on corrupt review-seen.json instead of returning empty set", async () => {
    await withIsolatedData(async () => {
      const ws = await ensureDefaultWorkspace();
      const file = `${workspaceDir(ws.id)}/review-seen.json`;
      await writeFile(file, "{ broken", "utf8");
      await expect(listSeenReviewCommentIds()).rejects.toThrow(
        /Corrupt review-seen log/,
      );
    });
  });
});

describe("digest corrupt file safety", () => {
  it("throws on corrupt digest.json instead of returning empty queue", async () => {
    await withIsolatedData(async () => {
      const ws = await ensureDefaultWorkspace();
      const file = `${workspaceDir(ws.id)}/digest.json`;
      await writeFile(file, "not json", "utf8");
      await expect(listPendingDigests()).rejects.toThrow(
        /Corrupt digest queue/,
      );
    });
  });
});
