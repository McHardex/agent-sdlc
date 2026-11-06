import { describe, expect, it } from "vitest";
import { formatStackedPrLayerTask } from "../src/stackedPrBrief.ts";
import { plannedToStackedPrLayers } from "../src/stackedPrPlanner.ts";
import {
  loadStackedPrManifest,
  saveStackedPrManifest,
  stackedPrBranchSuffixGuidance,
  stackedPrPositionLabel,
} from "../src/stackedPrs.ts";
import { withIsolatedData } from "./helpers.ts";

describe("stacked PR helpers", () => {
  it("persists and loads a stack manifest", async () => {
    await withIsolatedData(async () => {
      const layers = plannedToStackedPrLayers([
        {
          title: "Foundation",
          scope: "schema + core",
          acceptance: "CI green",
        },
        {
          title: "UI",
          scope: "wire UI",
          acceptance: "usable",
          dependsOn: "layer 1",
        },
      ]);
      layers[0]!.status = "coding";
      await saveStackedPrManifest({
        ticketId: "GH-99",
        createdAt: "2026-11-02T00:00:00.000Z",
        updatedAt: "2026-11-02T00:00:00.000Z",
        sourceText: "Build API and UI",
        repoUrl: "https://github.com/example/x.git",
        reason: "test",
        layers,
      });
      const loaded = await loadStackedPrManifest("GH-99");
      expect(loaded?.layers).toHaveLength(2);
      expect(loaded?.layers[0]?.status).toBe("coding");
      expect(stackedPrPositionLabel(loaded!, 2)).toBe("GH-99 · layer 2/2");
    });
  });

  it("formats a layer brief with branch suffix guidance", () => {
    const layers = plannedToStackedPrLayers([
      { title: "A", scope: "a", acceptance: "ok" },
      { title: "B", scope: "b", acceptance: "ok" },
    ]);
    const stack = {
      ticketId: "GH-99",
      createdAt: "2026-11-02T00:00:00.000Z",
      updatedAt: "2026-11-02T00:00:00.000Z",
      sourceText: "Build API and UI",
      repoUrl: "https://github.com/example/x.git",
      reason: "test",
      layers,
    };
    const brief = formatStackedPrLayerTask({ stack, layer: layers[0]! });
    expect(brief).toMatch(/Layer 1 of 2/);
    expect(brief).toContain(stackedPrBranchSuffixGuidance(1));
    expect(brief).toMatch(/Atomic/i);
  });
});
