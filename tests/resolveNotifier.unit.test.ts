import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { resolveNotifier } from "../src/resolveNotifier.ts";
import * as logMod from "../src/log.ts";

describe("resolveNotifier", () => {
  beforeEach(() => {
    vi.spyOn(logMod.log, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("warns when telegram is requested but credentials are missing", async () => {
    const n = resolveNotifier({
      kind: "telegram",
      botToken: "",
      chatId: "",
      webhookUrl: "",
    });
    await n.notify({ title: "t", body: "b" });
    expect(logMod.log.warn).toHaveBeenCalledWith(
      "notifier",
      "Falling back to console alerts",
      expect.objectContaining({ requestedKind: "telegram" }),
    );
  });
});
