import { describe, expect, it, vi } from "vitest";
import { processHumanReply } from "../src/processHumanReply.ts";
import { memory } from "../src/memory.ts";
import { withIsolatedData, scriptedJudge } from "./helpers.ts";

describe("processHumanReply factory status", () => {
  it("answers status asks with factory_status (no Judge)", async () => {
    await withIsolatedData(async () => {
      const notify = vi.fn(async () => {});
      const result = await processHumanReply({
        text: "what's next?",
        source: "test",
        memory,
        judge: scriptedJudge(),
        notifier: { notify },
      });
      expect(result.status).toBe("factory_status");
      expect(notify).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Factory status",
          bodyIsHtml: true,
        }),
      );
    });
  });
});
