/**
 * DesignPort placeholder.
 * Live design context comes from Figma MCP on the coder (Cloud Agents),
 * via the Figma URL placed in the coding brief — not REST.
 */
import type { DesignPort, DesignSnapshot } from "./ports.ts";

export const stubDesign: DesignPort = {
  async getSnapshot({ fileKey, nodeId }) {
    return {
      fileKey,
      nodeId,
      title: "mcp-via-coder",
      summary:
        "No control-plane pre-fetch. Coder uses Figma MCP get_design_context on the brief URL.",
      url: nodeId
        ? `https://www.figma.com/design/${fileKey}?node-id=${encodeURIComponent(nodeId.replace(/:/g, "-"))}`
        : `https://www.figma.com/design/${fileKey}`,
    };
  },
};

/** Scripted snapshot for demos / tests that still exercise DesignPort. */
export function createScriptedDesign(snapshot: DesignSnapshot): DesignPort {
  return {
    async getSnapshot() {
      return snapshot;
    },
  };
}
