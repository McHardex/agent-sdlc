/**
 * Layer 2 — attention router (now / digest / silent + why).
 */
import { describe, expect, it } from "vitest";
import { routeAttention } from "../src/attentionRouter.ts";
import { listPendingDigests } from "../src/digest.ts";
import {
  judgeWithNotify,
  notifierStub,
  scriptedJudge,
  withIsolatedData,
} from "./helpers.ts";

describe("routeAttention", () => {
  it("passes bodyIsHtml through to the notifier", async () => {
    const titles: string[] = [];
    const flags: Array<boolean | undefined> = [];
    const notifier = {
      async notify(n: {
        title: string;
        body: string;
        bodyIsHtml?: boolean;
      }) {
        titles.push(n.title);
        flags.push(n.bodyIsHtml);
      },
    };
    await routeAttention({
      judge: scriptedJudge(),
      notifier,
      outcome: "needs_you",
      title: "I need a decision from you",
      body: "<b>Ticket</b>\n<code>GH-1</code>",
      bodyIsHtml: true,
    });
    expect(titles[0]).toMatch(/decision/i);
    expect(flags[0]).toBe(true);
  });

  it("pings now with a why", async () => {
    await withIsolatedData(async () => {
      const notifier = notifierStub();
      const judgment = await routeAttention({
        judge: judgeWithNotify(scriptedJudge(), () => "now"),
        notifier,
        outcome: "pr_opened",
        title: "PR ready",
        body: "https://github.com/example/test/pull/1",
        scope: "test",
      });
      expect(judgment.action).toBe("now");
      expect(judgment.reason).toMatch(/now/i);
      expect(notifier.titles).toContain("PR ready");
    });
  });

  it("holds digest with why for morning briefing", async () => {
    await withIsolatedData(async () => {
      const notifier = notifierStub();
      const judgment = await routeAttention({
        judge: judgeWithNotify(scriptedJudge(), () => "digest"),
        notifier,
        outcome: "queued",
        title: "Waiting in queue",
        body: "GH-99 behind another job",
        scope: "test",
      });
      expect(judgment.action).toBe("digest");
      expect(notifier.titles).toHaveLength(0);
      const pending = await listPendingDigests();
      expect(pending).toHaveLength(1);
      expect(pending[0]?.reason).toMatch(/digest/i);
    });
  });

  it("stays silent without enqueue or ping", async () => {
    await withIsolatedData(async () => {
      const notifier = notifierStub();
      const judgment = await routeAttention({
        judge: judgeWithNotify(scriptedJudge(), () => "silent"),
        notifier,
        outcome: "ignored_noise",
        title: "Noise",
        body: "lgtm",
        scope: "test",
      });
      expect(judgment.action).toBe("silent");
      expect(notifier.titles).toHaveLength(0);
      expect(await listPendingDigests()).toHaveLength(0);
    });
  });

  it("force-pings needs_you / pr_opened / paused_budget even if Judge says digest", async () => {
    await withIsolatedData(async () => {
      const notifier = notifierStub();
      for (const outcome of ["needs_you", "pr_opened", "paused_budget"] as const) {
        notifier.titles.length = 0;
        const judgment = await routeAttention({
          judge: judgeWithNotify(scriptedJudge(), () => "digest"),
          notifier,
          outcome,
          title: `Force ${outcome}`,
          body: "must interrupt",
          scope: "test",
        });
        expect(judgment.action).toBe("now");
        expect(judgment.reason).toContain("force-now");
        expect(notifier.titles).toContain(`Force ${outcome}`);
        expect(await listPendingDigests()).toHaveLength(0);
      }
    });
  });
});
