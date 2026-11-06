/**
 * Concurrent cloud agent seats — hermetic runJob (no Cloud Agent spend).
 */
import { describe, expect, it } from "vitest";
import { runJob } from "../src/runJob.ts";
import { latestByTicketId } from "../src/jobState.ts";
import {
  ensureDefaultWorkspace,
  getActiveWorkspace,
  updateWorkspace,
} from "../src/workspace.ts";
import { permissiveCi } from "../src/ci.ts";
import type { CloudAgentCoderPort } from "../src/ports.ts";
import {
  fakeStartTaskResult,
  judgeWithNotify,
  memoryStub,
  notifierStub,
  scriptedJudge,
  withIsolatedData,
} from "./helpers.ts";

function countingCoder(): CloudAgentCoderPort {
  return {
    async startTask(input) {
      const n = Number(String(input.task).match(/GH-(\d+)/)?.[1] ?? 1);
      return {
        ...fakeStartTaskResult({
          task: input.task,
          prNumber: 200 + n,
          branch: `cursor/seat-${n}`,
        }),
        agentId: `bc-seat-${n}`,
      };
    },
    async followUp() {
      return { pushed: true as const };
    },
    async steer() {
      return { delivery: "steered" as const };
    },
  };
}

describe("scheduler cloud agent seats (hermetic)", () => {
  it(
    "under a parallel burst, peak in-flight coders respects maxCloudAgentSeats",
    async () => {
      await withIsolatedData(async () => {
        await ensureDefaultWorkspace();
        const ws = await getActiveWorkspace();
        await updateWorkspace(ws.id, { maxCloudAgentSeats: 3 });

        const mem = memoryStub();
        let inFlight = 0;
        let peak = 0;
        const coder: CloudAgentCoderPort = {
          async startTask(input) {
            inFlight += 1;
            peak = Math.max(peak, inFlight);
            // Hold the slot open so siblings still see us as running.
            await new Promise((r) => setTimeout(r, 50));
            const id = String(input.task).match(/GH-\d+/)?.[0] ?? "?";
            const result = {
              ...fakeStartTaskResult({
                task: input.task,
                prNumber: 300 + peak + inFlight,
                branch: `cursor/burst-${id}`,
              }),
              agentId: `bc-burst-${id}`,
            };
            inFlight -= 1;
            return result;
          },
          async followUp() {
            return { pushed: true as const };
          },
          async steer() {
            return { delivery: "steered" as const };
          },
        };

        const mk = (n: number) =>
          runJob({
            eventId: `burst-${n}`,
            ticketId: `GH-${n}`,
            text: `Fix a typo in docs for GH-${n} — single PR only.`,
            repoUrl: "https://github.com/example/test.git",
            dailySpendUsd: 0,
            dailyCapUsd: 40,
            monthlySpendUsd: 0,
            monthlyCapUsd: 100,
            coder,
            ci: permissiveCi,
            judge: judgeWithNotify(scriptedJudge(), () => "silent"),
            memory: mem,
            notifier: notifierStub(),
            skipDeliveryShape: true,
            qualityGate: async () => ({
              clean: true,
              findings: [],
              summary: "test-skip",
            }),
          });

        const results = await Promise.all([70, 71, 72, 73, 74, 75].map(mk));
        expect(peak).toBeGreaterThan(0);
        expect(peak).toBeLessThanOrEqual(3);
        expect(
          results.every(
            (r) => r.status === "pr_opened" || r.status === "queued",
          ),
        ).toBe(true);
      });
    },
    20_000,
  );

  it("queues a second ticket when maxCloudAgentSeats is 1", async () => {
    await withIsolatedData(async () => {
      await ensureDefaultWorkspace();
      const ws = await getActiveWorkspace();
      await updateWorkspace(ws.id, { maxCloudAgentSeats: 1 });

      const mem = memoryStub();
      await mem.saveJob({
        eventId: "plant-running",
        status: "running",
        detail: "planted",
        createdAt: new Date().toISOString(),
        ticketId: "GH-1",
        repoUrl: "https://github.com/example/test.git",
        agentId: "bc-plant",
      });

      const second = await runJob({
        eventId: "slot-second",
        ticketId: "GH-2",
        text: "Fix typo in README for GH-2",
        repoUrl: "https://github.com/example/test.git",
        dailySpendUsd: 0,
        dailyCapUsd: 40,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100,
        coder: countingCoder(),
        ci: permissiveCi,
        judge: judgeWithNotify(scriptedJudge(), () => "silent"),
        memory: mem,
        notifier: notifierStub(),
      });
      expect(second.status).toBe("queued");
    });
  });

  it("starts an independent ticket beside a runner when slots allow", async () => {
    await withIsolatedData(async () => {
      await ensureDefaultWorkspace();
      const ws = await getActiveWorkspace();
      await updateWorkspace(ws.id, { maxCloudAgentSeats: 3 });

      const mem = memoryStub();
      await mem.saveJob({
        eventId: "plant-running-2",
        status: "running",
        detail: "planted",
        createdAt: new Date().toISOString(),
        ticketId: "GH-1",
        repoUrl: "https://github.com/example/test.git",
        agentId: "bc-plant",
      });

      const result = await runJob({
        eventId: "slot-parallel",
        ticketId: "GH-9",
        text: "Fix typo in CONTINUITY for GH-9",
        repoUrl: "https://github.com/example/test.git",
        dailySpendUsd: 0,
        dailyCapUsd: 40,
        monthlySpendUsd: 0,
        monthlyCapUsd: 100,
        coder: countingCoder(),
        ci: permissiveCi,
        judge: judgeWithNotify(scriptedJudge(), () => "silent"),
        memory: mem,
        notifier: notifierStub(),
      });

      expect(result.status).toBe("pr_opened");
      const latest = latestByTicketId(await mem.listJobs());
      expect(latest.get("GH-1")?.status).toBe("running");
      expect(latest.get("GH-9")?.status).toBe("pr_opened");
    });
  });
});
