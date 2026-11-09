import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { OPERATOR_HTML } from "../src/operatorUi.ts";
import { runWayfinderGate } from "../src/runJob/productGates.ts";
import { skillPlaybookOrEmpty } from "../src/skillPlaybooks.ts";
import {
  applySkillPoint,
  buildSkillProofPoints,
  codeReviewNote,
  missedCount,
  noteCodeReviewAgents,
  revertSkillText,
  skillMissDrafts,
  skillProofView,
  skillTextHash,
  skillTextLabel,
  wayfinderPointResult,
} from "../src/skillProof.ts";
import type { SkillProofRow } from "../src/skillProof.ts";
import { withIsolatedData } from "./helpers.ts";

const WAYFINDER_POINT = "Coding started before the map was settled";

describe("skill proof", () => {
  it("counts only the rows where the point happened", () => {
    const rows: SkillProofRow[] = [
      { ticket: "owner/repo#1", text: "1 Nov", missed: true, note: "The point happened." },
      { ticket: "owner/repo#2", text: "1 Nov", missed: false, note: "The point did not happen." },
      { ticket: "owner/repo#3", text: "9 Nov", missed: true, note: "The point happened." },
    ];
    expect(missedCount(rows)).toBe(2);
    expect(missedCount([])).toBe(0);
    expect(skillTextLabel("2026-11-09T12:00:00.000Z")).toBe("9 Nov");
    expect(skillTextHash("same")).toBe(skillTextHash("same"));
    expect(skillTextHash("same")).not.toBe(skillTextHash("other"));
  });

  it("names a wayfinder miss only when coding starts without a settled map", () => {
    expect(wayfinderPointResult("vitest-skip", true)).toBeNull();
    expect(wayfinderPointResult("wayfinder-fail-open:down", true)).toEqual({
      missed: true,
      note: "Coding started. The map was not settled.",
    });
    expect(wayfinderPointResult("clear", true)?.missed).toBe(false);
    expect(wayfinderPointResult("ask", false)?.missed).toBe(false);
    expect(codeReviewNote(0).missed).toBe(false);
    expect(codeReviewNote(2)).toEqual({ missed: true, note: "A second agent started." });
  });

  it("saves one row per ticket and does not clear a miss", async () => {
    await withIsolatedData(async () => {
      const body = skillPlaybookOrEmpty("wayfinder");
      await applySkillPoint({
        skill: "wayfinder",
        pointId: "map-before-coding",
        ticket: "owner/repo#1",
        missed: true,
        note: "Coding started. The map was not settled.",
        body,
        now: "2026-11-02T12:00:00.000Z",
      });
      await applySkillPoint({
        skill: "wayfinder",
        pointId: "map-before-coding",
        ticket: "owner/repo#1",
        missed: false,
        note: "The map was settled before coding.",
        body,
        now: "2026-11-03T12:00:00.000Z",
      });
      const point = (await skillProofView()).find((row) => row.skill === "wayfinder");
      expect(point?.current.rows).toEqual([
        {
          ticket: "owner/repo#1",
          text: "2 Nov",
          missed: true,
          note: "Coding started. The map was not settled.",
        },
      ]);
      expect(point?.canRevert).toBe(false);
    });
  });

  it("marks a second agent only after the code-review text was loaded", async () => {
    await withIsolatedData(async () => {
      await noteCodeReviewAgents("owner/repo#4", 2);
      expect(await skillProofView()).toEqual([]);
      await applySkillPoint({
        skill: "matt-pocock-code-review",
        pointId: "second-agent",
        ticket: "owner/repo#4",
        missed: false,
        note: "One agent. No second start.",
        body: skillPlaybookOrEmpty("matt-pocock-code-review"),
        now: "2026-11-02T12:00:00.000Z",
      });
      await noteCodeReviewAgents("owner/repo#4", 2);
      const point = (await skillProofView()).find((row) => row.pointId === "second-agent");
      expect(point?.current.rows[0]).toMatchObject({
        ticket: "owner/repo#4",
        missed: true,
        note: "A second agent started.",
      });
    });
  });

  it("shows the text on disk beside the other saved text", () => {
    const older = "older text";
    const newer = "newer text";
    const point = WAYFINDER_POINT;
    const data = {
      texts: [
        { skill: "wayfinder", hash: skillTextHash(older), label: "2 Nov", body: older, since: "2026-11-02T00:00:00.000Z" },
        { skill: "wayfinder", hash: skillTextHash(newer), label: "9 Nov", body: newer, since: "2026-11-09T00:00:00.000Z" },
      ],
      rows: [
        { ticket: "owner/repo#1", skill: "wayfinder", point, textHash: skillTextHash(older), missed: true, note: "miss", at: "2026-11-02T00:00:00.000Z" },
        { ticket: "owner/repo#2", skill: "wayfinder", point, textHash: skillTextHash(newer), missed: false, note: "held", at: "2026-11-09T00:00:00.000Z" },
        { ticket: "owner/repo#3", skill: "wayfinder", point, textHash: skillTextHash(newer), missed: true, note: "miss", at: "2026-11-09T01:00:00.000Z" },
      ],
    };
    const onNew = buildSkillProofPoints(data, { wayfinder: skillTextHash(newer) })[0];
    expect(onNew?.canRevert).toBe(true);
    expect(onNew?.previous.rows.map((row) => row.ticket)).toEqual(["owner/repo#1"]);
    expect(onNew?.current.rows.map((row) => row.ticket)).toEqual(["owner/repo#2", "owner/repo#3"]);
    const onOld = buildSkillProofPoints(data, { wayfinder: skillTextHash(older) })[0];
    expect(onOld?.canRevert).toBe(false);
    expect(onOld?.current.rows.map((row) => row.ticket)).toEqual(["owner/repo#1"]);
    expect(onOld?.previous.rows.map((row) => row.ticket)).toEqual(["owner/repo#2", "owner/repo#3"]);
    expect(skillMissDrafts([onNew!], [])).toEqual([]);
    expect(skillMissDrafts([onOld!], [])).toEqual([]);
    const noisy = buildSkillProofPoints(
      {
        ...data,
        rows: [
          ...data.rows,
          { ticket: "owner/repo#4", skill: "wayfinder", point, textHash: skillTextHash(newer), missed: true, note: "miss", at: "2026-11-09T02:00:00.000Z" },
        ],
      },
      { wayfinder: skillTextHash(newer) },
    )[0]!;
    const drafts = skillMissDrafts([noisy], []);
    expect(drafts.map((draft) => draft.id)).toEqual(["skill:wayfinder:map-before-coding"]);
    expect(drafts[0]?.evidence).toContain("owner/repo#3");
    expect(skillMissDrafts([noisy], [{ id: "skill:wayfinder:map-before-coding" }])).toEqual([]);
  });

  it("puts the older text back and keeps the frontmatter", async () => {
    await withIsolatedData(async () => {
      const root = await mkdtemp(path.join(tmpdir(), "skill-revert-"));
      await mkdir(path.join(root, "wayfinder"), { recursive: true });
      const older = "older text";
      const newer = "newer text";
      await applySkillPoint({
        skill: "wayfinder",
        pointId: "map-before-coding",
        ticket: "owner/repo#1",
        missed: true,
        note: "miss",
        body: older,
        now: "2026-11-02T00:00:00.000Z",
      });
      await applySkillPoint({
        skill: "wayfinder",
        pointId: "map-before-coding",
        ticket: "owner/repo#2",
        missed: false,
        note: "held",
        body: newer,
        now: "2026-11-09T00:00:00.000Z",
      });
      const file = path.join(root, "wayfinder", "SKILL.md");
      await writeFile(file, "---\nname: wayfinder\n---\nnewer text\n");
      expect(await revertSkillText("wayfinder", root)).toEqual({ ok: true });
      const raw = await readFile(file, "utf8");
      expect(raw).toContain("name: wayfinder");
      expect(raw).toContain("older text");
      expect(raw).not.toContain("newer text");
      expect(await revertSkillText("wayfinder", root)).toEqual({
        ok: false,
        reason: "The file is already an older text.",
      });
      expect(await revertSkillText("not-a-skill")).toEqual({
        ok: false,
        reason: "That skill is not measured yet.",
      });
    });
  });

  it("records a settled wayfinder check and skips the vitest shortcut", async () => {
    await withIsolatedData(async () => {
      expect(await runWayfinderGate({ who: "owner/repo#8", text: "Rebuild the settings page" })).toBeNull();
      expect(await skillProofView()).toEqual([]);
      expect(
        await runWayfinderGate({
          who: "owner/repo#8",
          text: "Rebuild the settings page\n## Wayfinder settled\n",
        }),
      ).toBeNull();
      const point = (await skillProofView()).find((row) => row.skill === "wayfinder");
      expect(point?.current.rows[0]).toMatchObject({
        ticket: "owner/repo#8",
        missed: false,
        note: "The map was already settled.",
      });
    });
  });

  it("puts a Skills tab on the operator page and the script parses", () => {
    expect(OPERATOR_HTML).toContain('id="tabSkillsBtn"');
    expect(OPERATOR_HTML).toContain('id="panelSkills"');
    expect(OPERATOR_HTML).toContain("/api/operator/skills");
    expect(OPERATOR_HTML).toContain("/api/operator/skills/revert");
    expect(OPERATOR_HTML).toContain("No skill runs yet.");
    expect(OPERATOR_HTML).toContain("No tickets yet");
    expect(OPERATOR_HTML).toContain("Put the old text back");
    expect(OPERATOR_HTML).not.toContain("Sample rows");
    const script = OPERATOR_HTML.slice(
      OPERATOR_HTML.lastIndexOf("<script>") + "<script>".length,
      OPERATOR_HTML.lastIndexOf("</script>"),
    );
    expect(() => new Function(script)).not.toThrow();
  });
});
