import { writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  ensureDefaultWorkspace,
  workspaceDir,
} from "../src/workspace.ts";
import {
  loadLastBrief,
  resolveBriefItem,
  saveLastBrief,
  type LastBriefItem,
} from "../src/lastBrief.ts";
import { withIsolatedData } from "./helpers.ts";

const items: LastBriefItem[] = [
  {
    ticketId: "GH-30",
    status: "pr_opened",
    section: "review",
    rank: 1,
    summary: "Wire spend display",
    prUrl: "https://github.com/a/b/pull/40",
  },
  {
    ticketId: "GH-31",
    status: "pr_opened",
    section: "review",
    rank: 2,
    summary: "Fix briefing",
    prUrl: "https://github.com/a/b/pull/41",
  },
  {
    ticketId: "GH-10",
    status: "needs_you",
    section: "do_now",
    rank: 1,
    summary: "Pick a color",
  },
];

describe("lastBrief", () => {
  it("saves and loads the snapshot", async () => {
    await withIsolatedData(async () => {
      await saveLastBrief({
        sentAt: "2026-11-02T08:00:00.000Z",
        items,
      });
      const loaded = await loadLastBrief();
      expect(loaded?.items).toHaveLength(3);
      expect(loaded?.items[0]?.ticketId).toBe("GH-30");
    });
  });

  it("throws on corrupt lastBrief.json", async () => {
    await withIsolatedData(async () => {
      const ws = await ensureDefaultWorkspace();
      const file = `${workspaceDir(ws.id)}/lastBrief.json`;
      await writeFile(file, "{ not json", "utf8");
      await expect(loadLastBrief()).rejects.toThrow(/Corrupt JSON/);
    });
  });

  it("throws when JSON omits required fields", async () => {
    await withIsolatedData(async () => {
      const ws = await ensureDefaultWorkspace();
      const file = `${workspaceDir(ws.id)}/lastBrief.json`;
      await writeFile(file, JSON.stringify({ items: [] }), "utf8");
      await expect(loadLastBrief()).rejects.toThrow(/Invalid lastBrief/);
    });
  });

  it("resolves by ticket, PR number, and review rank", () => {
    expect(resolveBriefItem("what's GH-30 about?", items)?.ticketId).toBe(
      "GH-30",
    );
    expect(resolveBriefItem("look at PR 41", items)?.ticketId).toBe("GH-31");
    expect(resolveBriefItem("tell me about #1", items)?.ticketId).toBe(
      "GH-30",
    );
    expect(resolveBriefItem("the top review", items)?.ticketId).toBe("GH-30");
    expect(resolveBriefItem("vague stuff", items)).toBeUndefined();
  });
});
