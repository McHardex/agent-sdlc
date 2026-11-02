import { describe, expect, it } from "vitest";
import {
  cloudAgentUrlFromId,
  resolveCloudAgentUrl,
} from "../src/cloudAgentUrl.ts";

describe("cloudAgentUrl", () => {
  it("builds the Cursor agents UI from id", () => {
    expect(cloudAgentUrlFromId("bc-abc")).toBe(
      "https://cursor.com/agents/bc-abc",
    );
  });

  it("prefers API url, else derives from id", () => {
    expect(
      resolveCloudAgentUrl({
        agentUrl: "https://cursor.com/agents/bc-from-api",
        agentId: "bc-other",
      }),
    ).toBe("https://cursor.com/agents/bc-from-api");
    expect(resolveCloudAgentUrl({ agentId: "bc-only" })).toBe(
      "https://cursor.com/agents/bc-only",
    );
    expect(resolveCloudAgentUrl({})).toBeUndefined();
  });
});
