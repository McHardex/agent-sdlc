import { describe, expect, it } from "vitest";
import {
  allowlistFromModels,
  bandForModel,
  discoverCloudAgentCoderModelAllowlist,
} from "../src/cloudAgentCoderModels.ts";

describe("bandForModel", () => {
  it("buckets common Cloud Agents models", () => {
    expect(bandForModel({ id: "composer-2", displayName: "Composer 2" })).toBe(
      "cheap",
    );
    expect(
      bandForModel({
        id: "claude-4.6-sonnet",
        displayName: "Claude 4.6 Sonnet",
      }),
    ).toBe("standard");
    expect(
      bandForModel({
        id: "claude-4.6-sonnet-thinking",
        displayName: "Claude 4.6 Sonnet (Thinking)",
      }),
    ).toBe("strong");
    expect(
      bandForModel({ id: "claude-4-opus", displayName: "Claude Opus" }),
    ).toBe("strong");
  });
});

describe("allowlistFromModels", () => {
  it("picks one id per band from the catalog", () => {
    const allowlist = allowlistFromModels([
      { id: "composer-2", displayName: "Composer 2" },
      { id: "claude-4.6-sonnet", displayName: "Claude 4.6 Sonnet" },
      {
        id: "claude-4.6-sonnet-thinking",
        displayName: "Claude 4.6 Sonnet (Thinking)",
      },
    ]);
    expect(allowlist.cheap).toBe("composer-2");
    expect(allowlist.standard).toBe("claude-4.6-sonnet");
    expect(allowlist.strong).toBe("claude-4.6-sonnet-thinking");
  });
});

describe("discoverCloudAgentCoderModelAllowlist", () => {
  it("maps a hermetic GET /v1/models payload", async () => {
    const { allowlist, models } = await discoverCloudAgentCoderModelAllowlist({
      apiKey: "test-key",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            items: [
              { id: "composer-2", displayName: "Composer 2" },
              { id: "claude-4.6-sonnet", displayName: "Sonnet" },
            ],
          }),
          { status: 200 },
        ),
    });
    expect(models).toHaveLength(2);
    expect(allowlist.cheap).toBe("composer-2");
    expect(allowlist.standard).toBe("claude-4.6-sonnet");
  });

  it("returns empty on failure so Cursor defaults apply", async () => {
    const { allowlist } = await discoverCloudAgentCoderModelAllowlist({
      apiKey: "test-key",
      fetchImpl: async () => new Response("nope", { status: 500 }),
    });
    expect(allowlist).toEqual({});
  });
});
