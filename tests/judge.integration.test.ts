/**
 * Layer 2 — Judge integration tests.
 * Exercises createTypeSafeJudge ↔ runJob ↔ digest ↔ briefing ↔ plugs (no live TypeSafe calls).
 * Live smoke remains: npx tsx src/smoke-judge-live.ts
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  canUseTypeSafeJudge,
  createTypeSafeJudge,
} from "../src/typeSafeJudge.ts";
import { loadPlugs } from "../src/plugs.ts";
import { runJob } from "../src/runJob.ts";
import { sendMorningBriefing } from "../src/briefing.ts";
import {
  enqueueDigest,
  listPendingDigests,
} from "../src/digest.ts";
import {
  fakeCoder,
  judgeWithNotify,
  memoryStub,
  notifierStub,
  permissiveCi,
  scriptedJudge,
  scriptedSystemOne,
  withIsolatedData,
} from "./helpers.ts";

const savedEnv: Record<string, string | undefined> = {};

function stashEnv(keys: string[]) {
  for (const key of keys) savedEnv[key] = process.env[key];
}

function restoreEnv(keys: string[]) {
  for (const key of keys) {
    const v = savedEnv[key];
    if (v === undefined) delete process.env[key];
    else process.env[key] = v;
  }
}

afterEach(() => {
  restoreEnv(["JUDGE_API_KEY", "AI_GATEWAY_API_KEY", "JUDGE_MODE"]);
});

describe("createTypeSafeJudge (scripted TypeSafe)", () => {
  it("maps classify + shouldNotify from systemOne answers", async () => {
    const judge = createTypeSafeJudge({ systemOne: scriptedSystemOne });

    const ask = await judge.classify({ text: "Which color should we use?" });
    const ready = await judge.classify({ text: "Change the homepage title" });
    const nit = await judge.classify({ text: "lgtm" });

    expect(ask).toMatchObject({ label: "needs_you", priority: "P0" });
    expect(ready).toMatchObject({ label: "ready_to_code", priority: "P1" });
    expect(nit).toMatchObject({ label: "noise", priority: "P2" });

    expect(await judge.shouldNotify({ outcome: "pr_opened" })).toMatchObject({
      action: "now",
    });
    expect(await judge.shouldNotify({ outcome: "paused_budget" })).toMatchObject({
      action: "silent",
    });
    expect(await judge.shouldNotify({ outcome: "queued" })).toMatchObject({
      action: "digest",
    });
  });

  it("treats JUDGE_API_KEY as the only credential name", () => {
    stashEnv(["JUDGE_API_KEY", "AI_GATEWAY_API_KEY"]);
    delete process.env.JUDGE_API_KEY;
    expect(canUseTypeSafeJudge()).toBe(false);

    process.env.AI_GATEWAY_API_KEY = "old-gateway-key";
    expect(canUseTypeSafeJudge()).toBe(false);

    process.env.JUDGE_API_KEY = "judge-key";
    expect(canUseTypeSafeJudge()).toBe(true);
  });
});

describe("loadPlugs requires TypeSafe Judge", () => {
  it("throws when JUDGE_API_KEY is missing", async () => {
    stashEnv(["JUDGE_API_KEY", "TRACKER"]);
    delete process.env.JUDGE_API_KEY;
    process.env.TRACKER = "none";

    await withIsolatedData(async () => {
      await expect(loadPlugs()).rejects.toThrow(/JUDGE_API_KEY is required/);
    });
  });

  it("wires typesafe judge when key is set", async () => {
    stashEnv(["JUDGE_API_KEY", "TRACKER"]);
    process.env.JUDGE_API_KEY = "test-judge-key";
    process.env.TRACKER = "none";

    await withIsolatedData(async () => {
      const plugs = await loadPlugs();
      expect(typeof plugs.judge.classify).toBe("function");
      expect(typeof plugs.judge.shouldNotify).toBe("function");
    });
  });
});

describe("runJob + Judge", () => {
  it("routes needs_you to an immediate notify", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const notifier = notifierStub();
      const judge = judgeWithNotify(scriptedJudge(), (outcome) =>
        outcome === "needs_you" ? "now" : "silent",
      );

      const result = await runJob({
        eventId: "evt-ask",
        text: "Which color?",
        repoUrl: "https://github.com/example/test",
        dailySpendUsd: 0,
        dailyCapUsd: 5,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100, judge,
        coder: fakeCoder(),
        ci: permissiveCi,
        memory,
        notifier,
        ticketId: "GH-101",
      });

      expect(result.status).toBe("needs_you");
      expect(notifier.titles.some((t) => /Decision|GH-101/i.test(t))).toBe(
        true,
      );
    });
  });

  it("treats noise as ignored_noise without notifying", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const notifier = notifierStub();

      const result = await runJob({
        eventId: "evt-noise",
        text: "lgtm thanks",
        repoUrl: "https://github.com/example/test",
        dailySpendUsd: 0,
        dailyCapUsd: 5,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100,
        judge: scriptedJudge(),
        coder: fakeCoder(),
        ci: permissiveCi,
        memory,
        notifier,
        ticketId: "GH-102",
      });

      expect(result.status).toBe("ignored_noise");
      expect(notifier.titles).toHaveLength(0);
      expect(memory.rows.some((j) => j.status === "ignored_noise")).toBe(true);
    });
  });

  it("force-pings needs_you even when Judge would digest (F4)", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const notifier = notifierStub();
      const judge = judgeWithNotify(scriptedJudge(), () => "digest");

      await runJob({
        eventId: "evt-digest-ask",
        text: "Which logo?",
        repoUrl: "https://github.com/example/test",
        dailySpendUsd: 0,
        dailyCapUsd: 5,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100, judge,
        coder: fakeCoder(),
        ci: permissiveCi,
        memory,
        notifier,
        ticketId: "GH-103",
      });

      expect(notifier.titles.some((t) => /Decision|GH-103/i.test(t))).toBe(
        true,
      );
      expect(await listPendingDigests()).toHaveLength(0);
    });
  });

  it("force-pings PR ready even when Judge would stay silent (F5)", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const notifier = notifierStub();
      const judge = judgeWithNotify(scriptedJudge(), () => "silent");

      const result = await runJob({
        eventId: "evt-ready",
        text: "Change the homepage title to Hello",
        repoUrl: "https://github.com/example/test",
        dailySpendUsd: 0,
        dailyCapUsd: 5,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100, judge,
        coder: fakeCoder(),
        ci: permissiveCi,
        memory,
        notifier,
        ticketId: "GH-104",
      });

      expect(result.status).toBe("pr_opened");
      expect(result.detail).toMatch(/pull\/\d+/);
      expect(notifier.titles.some((t) => /PR ready/i.test(t))).toBe(true);
    });
  });
});

describe("digest queue", () => {
  it("enqueues and clears via briefing", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const notifier = notifierStub();

      await enqueueDigest({
        title: "Waiting in line",
        body: "GH-200 is queued",
        outcome: "queued",
      });
      expect(await listPendingDigests()).toHaveLength(1);

      await sendMorningBriefing({ memory, notifier });
      expect(notifier.bodies[0]).toMatch(/Waiting in line/);
      expect(await listPendingDigests()).toHaveLength(0);
    });
  });
});
