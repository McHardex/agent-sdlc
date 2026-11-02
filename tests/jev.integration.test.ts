/**
 * Layer 2 — Jev integration tests.
 * Exercises createJevAi ↔ runJob ↔ digest ↔ briefing ↔ plugs (no live TypeSafe calls).
 * Live smoke remains: npx tsx src/smoke-jev-live.ts
 */
import { afterEach, describe, expect, it } from "vitest";
import { canUseJevAi, createJevAi } from "../src/jevAi.ts";
import { loadPlugs } from "../src/plugs.ts";
import { sendMorningBriefing } from "../src/briefing.ts";
import {
  enqueueDigest,
  listPendingDigests,
} from "../src/digest.ts";
import {
  fakeCoder,
  hermeticRunJob,
  jevWithNotify,
  memoryStub,
  notifierStub,
  permissiveCi,
  scriptedJev,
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
  restoreEnv(["JEV_API_KEY", "AI_GATEWAY_API_KEY", "JEV_MODE"]);
});

describe("createJevAi (scripted TypeSafe)", () => {
  it("maps classify + shouldNotify from systemOne answers", async () => {
    const jev = createJevAi({ systemOne: scriptedSystemOne });

    const ask = await jev.classify({ text: "Which color should we use?" });
    const ready = await jev.classify({ text: "Change the homepage title" });
    const nit = await jev.classify({ text: "lgtm" });

    expect(ask).toMatchObject({ label: "needs_you", priority: "P0" });
    expect(ready).toMatchObject({ label: "ready_to_code", priority: "P1" });
    expect(nit).toMatchObject({ label: "noise", priority: "P2" });

    expect(await jev.shouldNotify({ outcome: "pr_opened" })).toMatchObject({
      action: "now",
    });
    expect(await jev.shouldNotify({ outcome: "paused_budget" })).toMatchObject({
      action: "silent",
    });
    expect(await jev.shouldNotify({ outcome: "queued" })).toMatchObject({
      action: "digest",
    });
  });

  it("treats JEV_API_KEY as the only credential name", () => {
    stashEnv(["JEV_API_KEY", "AI_GATEWAY_API_KEY"]);
    delete process.env.JEV_API_KEY;
    expect(canUseJevAi()).toBe(false);

    process.env.AI_GATEWAY_API_KEY = "old-gateway-key";
    expect(canUseJevAi()).toBe(false);

    process.env.JEV_API_KEY = "jev-key";
    expect(canUseJevAi()).toBe(true);
  });
});

describe("loadPlugs requires TypeSafe Jev", () => {
  it("throws when JEV_API_KEY is missing", async () => {
    stashEnv(["JEV_API_KEY"]);
    delete process.env.JEV_API_KEY;

    await withIsolatedData(async () => {
      await expect(loadPlugs()).rejects.toThrow(/JEV_API_KEY is required/);
    });
  });

  it("wires typesafe jev when key is set", async () => {
    stashEnv(["JEV_API_KEY"]);
    process.env.JEV_API_KEY = "test-jev-key";

    await withIsolatedData(async () => {
      const plugs = await loadPlugs();
      expect(typeof plugs.jev.classify).toBe("function");
      expect(typeof plugs.jev.shouldNotify).toBe("function");
    });
  });
});

describe("runJob + Jev", () => {
  it("routes needs_you to an immediate notify", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const notifier = notifierStub();
      const jev = jevWithNotify(scriptedJev(), (outcome) =>
        outcome === "needs_you" ? "now" : "silent",
      );

      const result = await hermeticRunJob({
        eventId: "evt-ask",
        text: "Which color?",
        repoUrl: "https://github.com/example/test",
        dailySpendUsd: 0,
        dailyCapUsd: 5,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100,
        jev,
        coder: fakeCoder(),
        ci: permissiveCi,
        memory,
        notifier,
        ticketId: "GH-101",
      });

      expect(result.status).toBe("needs_you");
      expect(notifier.titles).toContain("I need a decision from you");
    });
  });

  it("treats noise as ignored_noise without notifying", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const notifier = notifierStub();

      const result = await hermeticRunJob({
        eventId: "evt-noise",
        text: "lgtm thanks",
        repoUrl: "https://github.com/example/test",
        dailySpendUsd: 0,
        dailyCapUsd: 5,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100,
        jev: scriptedJev(),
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

  it("holds digest notify until morning briefing", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const notifier = notifierStub();
      const jev = jevWithNotify(scriptedJev(), () => "digest");

      await hermeticRunJob({
        eventId: "evt-digest-ask",
        text: "Which logo?",
        repoUrl: "https://github.com/example/test",
        dailySpendUsd: 0,
        dailyCapUsd: 5,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100,
        jev,
        coder: fakeCoder(),
        ci: permissiveCi,
        memory,
        notifier,
        ticketId: "GH-103",
      });

      expect(notifier.titles).toHaveLength(0);
      const pending = await listPendingDigests();
      expect(pending.length).toBeGreaterThan(0);
      expect(pending[0]?.outcome).toBe("needs_you");

      await sendMorningBriefing({ memory, notifier });

      expect(notifier.titles).toContain("Morning briefing");
      expect(notifier.bodies[0]).toMatch(/Held since last briefing/);
      expect(notifier.bodies[0]).toMatch(/GH-103|Which logo|needs_you/);
      expect(await listPendingDigests()).toHaveLength(0);
    });
  });

  it("opens a PR when Jev says ready_to_code and notify is silent", async () => {
    await withIsolatedData(async () => {
      const memory = memoryStub();
      const notifier = notifierStub();
      const jev = jevWithNotify(scriptedJev(), () => "silent");

      const result = await hermeticRunJob({
        eventId: "evt-ready",
        text: "Change the homepage title to Hello",
        repoUrl: "https://github.com/example/test",
        dailySpendUsd: 0,
        dailyCapUsd: 5,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100,
        jev,
        coder: fakeCoder(),
        ci: permissiveCi,
        memory,
        notifier,
        ticketId: "GH-104",
      });

      expect(result.status).toBe("pr_opened");
      expect(result.detail).toMatch(/pull\/\d+/);
      expect(notifier.titles).toHaveLength(0);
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
