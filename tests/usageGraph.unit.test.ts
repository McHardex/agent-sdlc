import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { OPERATOR_HTML } from "../src/operatorUi.ts";

type VizWindow = {
  AgentViz: {
    buildOption: (model: Record<string, unknown>, size: { width: number; height: number }, pins: Record<string, unknown>, view: Record<string, unknown>) => {
      series: Array<{
        type: string;
        layout: string;
        roam: string;
        force: { repulsion: number; layoutAnimation: boolean };
        lineStyle: { curveness: number };
        data: Array<{ id: string; x: number; symbolSize: number; itemStyle: { borderWidth: number; shadowBlur: number } }>;
      }>;
      graphic?: Array<{ style: { text: string } }>;
      animationDuration: number;
    };
    symbolSize: (weight: number, maxWeight: number) => number;
  };
  AgentUsage: {
    build: (data: Record<string, unknown>, face: string, format: Record<string, unknown>, selectedId?: string) => {
      rows: Array<{ id: string; label: string; valueText: string }>;
      graph: { mode: string; nodes: Array<{ id: string; role?: string }>; links: Array<{ source: string; target: string }> };
    };
  };
};

function loadViz(): VizWindow {
  const sandbox = { window: {} as VizWindow };
  const context = createContext(sandbox);
  runInContext(readFileSync("public/viz/forceGraph.js", "utf8"), context);
  runInContext(readFileSync("public/viz/usageModel.js", "utf8"), context);
  return sandbox.window;
}

const format = {
  usd: (n: number) => "$" + n,
  dur: (ms: number) => Math.round(ms / 60000) + "m",
  shortId: (id: string) => id.slice(id.lastIndexOf("/") + 1),
  stageLabel: (stage: string) => stage,
  reasonLabel: (reason: string) => reason,
};

describe("usage graph", () => {
  it("keeps a stage path in order and gives every node a clickable size", () => {
    const viz = loadViz();
    const built = viz.AgentUsage.build(
      {
        stages: [
          { stage: "intake", entered: 2, waitMs: 60_000, failures: 0 },
          { stage: "coding", entered: 2, waitMs: 600_000, failures: 0 },
        ],
        bottleneck: { stage: "coding", reason: "wait" },
      },
      "stage",
      format,
    );
    expect(built.graph.mode).toBe("pipeline");
    expect(built.graph.nodes.map((node) => node.id)).toEqual(["stage:intake", "stage:coding"]);
    expect(built.graph.links[0]).toMatchObject({ source: "stage:intake", target: "stage:coding" });
    expect(built.graph.nodes[1]?.role).toBe("bottleneck");

    const option = viz.AgentViz.buildOption(built.graph, { width: 800, height: 480 }, {}, { settled: true, zoom: 1 });
    const data = option.series[0]!.data;
    expect(option.series[0]!.layout).toBe("none");
    expect(option.series[0]!.roam).toBe("move");
    expect(option.series[0]!.lineStyle.curveness).toBe(0.28);
    expect(data[0]!.x).toBeLessThan(data[1]!.x);
    expect(data[0]!.symbolSize).toBeGreaterThanOrEqual(28);
    expect(data[1]!.symbolSize).toBeGreaterThan(data[0]!.symbolSize);
  });

  it("links a ticket to the day its spend was recorded", () => {
    const viz = loadViz();
    const built = viz.AgentUsage.build(
      {
        trend: [{ day: "2026-11-02" }],
        byTicket: [{ ticketId: "acme/app#3", usd: 4, runs: 1 }],
        facts: [{ at: "2026-11-02T10:00:00.000Z", kind: "coder_run", ticketId: "acme/app#3", usd: 4 }],
      },
      "ticket",
      format,
    );
    expect(built.rows.map((row) => row.label)).toEqual(["app#3"]);
    expect(built.rows[0]!.valueText).toBe("$4");
    expect(built.graph.links).toEqual([{ source: "day:2026-11-02", target: "ticket:acme/app#3", weight: 4 }]);
  });

  it("says when a face has nothing to measure", () => {
    const viz = loadViz();
    const built = viz.AgentUsage.build({ tools: [{ name: "Judge", calls: 0, errors: 0, costUsd: 0 }] }, "tool", format);
    expect(built.rows).toEqual([]);
    const option = viz.AgentViz.buildOption(built.graph, { width: 640, height: 480 }, {}, {});
    expect(option.series).toEqual([]);
    expect(option.graphic?.[0]!.style.text).toBe("Nothing measured on this face yet.");
  });

  it("uses force for a spend constellation and keeps a selected node readable", () => {
    const viz = loadViz();
    expect(viz.AgentViz.symbolSize(0, 10)).toBe(28);
    expect(viz.AgentViz.symbolSize(10, 10)).toBe(64);
    const option = viz.AgentViz.buildOption(
      {
        mode: "force",
        selectedId: "tool:Judge",
        nodes: [
          { id: "hub:tools", label: "This window", weight: 1, role: "neutral", hub: true },
          { id: "tool:Judge", label: "Judge", valueText: "2 calls", weight: 2, role: "spend" },
        ],
        links: [{ source: "hub:tools", target: "tool:Judge", weight: 2 }],
      },
      { width: 640, height: 480 },
      {},
      { zoom: 1 },
    );
    expect(option.series[0]!.layout).toBe("force");
    expect(option.series[0]!.force.repulsion).toBe(280);
    expect(option.series[0]!.force.layoutAnimation).toBe(true);
    expect(option.series[0]!.data[1]!.itemStyle.borderWidth).toBe(3);
    expect(option.series[0]!.data[1]!.itemStyle.shadowBlur).toBe(28);
    const still = viz.AgentViz.buildOption(
      { mode: "force", reducedMotion: true, nodes: [{ id: "a", label: "A", weight: 1, role: "spend" }], links: [] },
      { width: 640, height: 480 },
      {},
      {},
    );
    expect(still.animationDuration).toBe(0);
    expect(still.series[0]!.force.layoutAnimation).toBe(false);
  });

  it("puts the ranked list and graph module on the operator page", () => {
    expect(OPERATOR_HTML).toContain('id="usageList"');
    expect(OPERATOR_HTML).toContain('id="usageStats"');
    expect(OPERATOR_HTML).toContain('id="usageZoomReset"');
    expect(OPERATOR_HTML).toContain("/viz/forceGraph.js");
    expect(OPERATOR_HTML).toContain("/viz/usageModel.js");
    expect(OPERATOR_HTML).toContain("/viz/theme.css");
    expect(OPERATOR_HTML).toContain("AgentViz.mount");
    const script = OPERATOR_HTML.slice(
      OPERATOR_HTML.lastIndexOf("<script>") + "<script>".length,
      OPERATOR_HTML.lastIndexOf("</script>"),
    );
    expect(() => new Function(script)).not.toThrow();
  });
});
