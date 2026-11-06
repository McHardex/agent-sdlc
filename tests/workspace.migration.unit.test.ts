/**
 * Workspace on-disk migrations: webhook secret rename, legacy key drop, no env bake-in.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  getEffectiveSettings,
  getWorkspace,
  migrateLegacyIfNeeded,
  migrateTicketIntakeWebhookSecret,
  migrateWorkspaceOnDisk,
  normalizeWorkspaceFromRaw,
  workspaceBudgetPath,
  workspaceConfigPath,
  workspaceDir,
  workspaceJobsPath,
  workspaceReviewSeenPath,
  dataRoot,
} from "../src/workspace.ts";
import { withIsolatedData } from "./helpers.ts";

describe("migrateLegacyIfNeeded", () => {
  it("copies flat .data/*.json into the default workspace once", async () => {
    await withIsolatedData(async () => {
      const id = "legacyflat";
      await mkdir(workspaceDir(id), { recursive: true });
      await writeFile(
        workspaceConfigPath(id),
        JSON.stringify({
          id,
          name: "legacy",
          ciMode: "github",
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        }),
        "utf8",
      );
      await mkdir(dataRoot(), { recursive: true });
      await writeFile(
        path.join(dataRoot(), "jobs.json"),
        JSON.stringify([{ eventId: "e1", status: "queued", detail: "x", createdAt: "2026-01-01T00:00:00.000Z" }]),
        "utf8",
      );
      await writeFile(
        path.join(dataRoot(), "review-seen.json"),
        JSON.stringify({ ids: ["r1"] }),
        "utf8",
      );
      await writeFile(
        path.join(dataRoot(), "budget.json"),
        JSON.stringify({ daySpendUsd: 1 }),
        "utf8",
      );

      await migrateLegacyIfNeeded(id);

      expect(JSON.parse(await readFile(workspaceJobsPath(id), "utf8"))).toHaveLength(1);
      expect(JSON.parse(await readFile(workspaceReviewSeenPath(id), "utf8"))).toEqual({
        ids: ["r1"],
      });
      expect(await readFile(workspaceBudgetPath(id), "utf8")).toContain("daySpendUsd");
    });
  });
});

describe("migrateTicketIntakeWebhookSecret", () => {
  it("renames githubWebhookSecret onto ticketIntakeWebhookSecret without env", () => {
    const { diskSecret, shouldPersist } = migrateTicketIntakeWebhookSecret({
      id: "x",
      githubWebhookSecret: "from-disk-old",
    });
    expect(diskSecret).toBe("from-disk-old");
    expect(shouldPersist).toBe(true);
  });

  it("prefers the new field over the legacy field", () => {
    const { diskSecret, shouldPersist } = migrateTicketIntakeWebhookSecret({
      id: "x",
      ticketIntakeWebhookSecret: "new",
      githubWebhookSecret: "old",
    });
    expect(diskSecret).toBe("new");
    expect(shouldPersist).toBe(true);
  });

  it("does not bake env into the disk secret when both fields are empty", () => {
    const prev = process.env.TICKET_INTAKE_WEBHOOK_SECRET;
    process.env.TICKET_INTAKE_WEBHOOK_SECRET = "env-only-secret";
    try {
      const { diskSecret, shouldPersist } = migrateTicketIntakeWebhookSecret({
        id: "x",
        ticketIntakeWebhookSecret: "",
      });
      expect(diskSecret).toBe("");
      expect(shouldPersist).toBe(false);
    } finally {
      if (prev === undefined) delete process.env.TICKET_INTAKE_WEBHOOK_SECRET;
      else process.env.TICKET_INTAKE_WEBHOOK_SECRET = prev;
    }
  });
});

describe("workspace corrupt config", () => {
  it("getWorkspace throws on corrupt config.json", async () => {
    await withIsolatedData(async () => {
      const id = "badjson01";
      await mkdir(workspaceDir(id), { recursive: true });
      await writeFile(workspaceConfigPath(id), "{ broken", "utf8");
      await expect(getWorkspace(id)).rejects.toThrow(/Corrupt JSON/);
    });
  });
});

describe("workspace getWorkspace migration", () => {
  it("persists rename and drops legacy secret / API key names", async () => {
    await withIsolatedData(async () => {
      const id = "migtest01";
      await mkdir(workspaceDir(id), { recursive: true });
      await writeFile(
        workspaceConfigPath(id),
        JSON.stringify({
          id,
          name: "migrate-me",
          codingRepoUrl: "https://github.com/example/app.git",
          githubWebhookSecret: "legacy-hook",
          cursorApiKey: "legacy-cursor",
          jevApiKey: "legacy-jev",
          maxConcurrentCoders: 5,
          ciMode: "github",
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        }),
        "utf8",
      );

      const beforeRead = await getWorkspace(id);
      expect(beforeRead?.ticketIntakeWebhookSecret).toBe("legacy-hook");
      expect(beforeRead?.maxCloudAgentSeats).toBe(5);

      expect(await migrateWorkspaceOnDisk(id)).toBe(true);

      const ws = await getWorkspace(id);
      expect(ws?.ticketIntakeWebhookSecret).toBe("legacy-hook");
      expect(ws?.cloudAgentCoderApiKey).toBe("legacy-cursor");
      expect(ws?.judgeApiKey).toBe("legacy-jev");
      expect(ws?.maxCloudAgentSeats).toBe(5);

      const disk = JSON.parse(
        await readFile(workspaceConfigPath(id), "utf8"),
      ) as Record<string, unknown>;
      expect(disk.ticketIntakeWebhookSecret).toBe("legacy-hook");
      expect(disk).not.toHaveProperty("githubWebhookSecret");
      expect(disk).not.toHaveProperty("cursorApiKey");
      expect(disk).not.toHaveProperty("jevApiKey");
      expect(disk).not.toHaveProperty("maxConcurrentCoders");
      expect(disk.maxCloudAgentSeats).toBe(5);
      expect(disk.cloudAgentCoderApiKey).toBe("legacy-cursor");
      expect(disk.judgeApiKey).toBe("legacy-jev");
    });
  });

  it("coalesces flat tracker/notifier fields without persisting on read", () => {
    const normalized = normalizeWorkspaceFromRaw({
      id: "flat01",
      name: "flat",
      tracker: "github",
      trackerLabel: "agent",
      notifier: "telegram",
      notifierSettings: { kind: "console", botToken: "", chatId: "", webhookUrl: "" },
      slackWebhookUrl: "https://hooks.slack.com/legacy",
    });
    expect(normalized.trackerSettings.kind).toBe("github");
    expect(normalized.trackerSettings.label).toBe("agent");
    expect(normalized.notifierSettings.kind).toBe("telegram");
  });

  it("migrates legacy slack webhook into notifierSettings on disk", async () => {
    await withIsolatedData(async () => {
      const id = "slacklegacy";
      await mkdir(workspaceDir(id), { recursive: true });
      await writeFile(
        workspaceConfigPath(id),
        JSON.stringify({
          id,
          name: "slack-legacy",
          notifier: "slack",
          slackWebhookUrl: "https://hooks.slack.com/services/x/y/z",
          notifierSettings: { kind: "console", botToken: "", chatId: "", webhookUrl: "" },
          ciMode: "github",
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        }),
        "utf8",
      );
      expect(await migrateWorkspaceOnDisk(id)).toBe(true);
      const ws = await getWorkspace(id);
      expect(ws?.notifierSettings.kind).toBe("slack");
      expect(ws?.notifierSettings.webhookUrl).toBe(
        "https://hooks.slack.com/services/x/y/z",
      );
      const disk = JSON.parse(
        await readFile(workspaceConfigPath(id), "utf8"),
      ) as Record<string, unknown>;
      expect(disk).not.toHaveProperty("slackWebhookUrl");
      expect(disk).not.toHaveProperty("notifier");
    });
  });

  it("falls back to env for effective settings without writing env into config", async () => {
    await withIsolatedData(async () => {
      const prevSecret = process.env.TICKET_INTAKE_WEBHOOK_SECRET;
      const prevCoder = process.env.CLOUD_AGENT_CODER_API_KEY;
      const prevJudge = process.env.JUDGE_API_KEY;
      process.env.TICKET_INTAKE_WEBHOOK_SECRET = "env-webhook-secret";
      process.env.CLOUD_AGENT_CODER_API_KEY = "env-coder";
      process.env.JUDGE_API_KEY = "env-judge";
      try {
        const id = "envonly01";
        await mkdir(workspaceDir(id), { recursive: true });
        await writeFile(
          workspaceConfigPath(id),
          JSON.stringify({
            id,
            name: "env-only",
            codingRepoUrl: "https://github.com/example/app.git",
            ticketIntakeWebhookSecret: "",
            cloudAgentCoderApiKey: "",
            judgeApiKey: "",
            ciMode: "github",
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          }),
          "utf8",
        );
        // Point active workspace at this id
        await writeFile(
          path.join(process.env.AGENT_SDLC_DATA_DIR!, "active.json"),
          JSON.stringify({ workspaceId: id, runState: "stopped" }),
          "utf8",
        );

        const settings = await getEffectiveSettings();
        expect(settings.ticketIntakeWebhookSecret).toBe("env-webhook-secret");
        expect(settings.cloudAgentCoderApiKey).toBe("env-coder");
        expect(settings.judgeApiKey).toBe("env-judge");

        const disk = JSON.parse(
          await readFile(workspaceConfigPath(id), "utf8"),
        ) as Record<string, unknown>;
        expect(disk.ticketIntakeWebhookSecret).toBe("");
        expect(disk.cloudAgentCoderApiKey).toBe("");
        expect(disk.judgeApiKey).toBe("");
      } finally {
        if (prevSecret === undefined) delete process.env.TICKET_INTAKE_WEBHOOK_SECRET;
        else process.env.TICKET_INTAKE_WEBHOOK_SECRET = prevSecret;
        if (prevCoder === undefined) delete process.env.CLOUD_AGENT_CODER_API_KEY;
        else process.env.CLOUD_AGENT_CODER_API_KEY = prevCoder;
        if (prevJudge === undefined) delete process.env.JUDGE_API_KEY;
        else process.env.JUDGE_API_KEY = prevJudge;
      }
    });
  });
});
