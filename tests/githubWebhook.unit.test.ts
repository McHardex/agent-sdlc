import { createHmac } from "node:crypto";
import { describe, expect, it, vi, afterEach } from "vitest";
import {
  handleGithubWebhookEvent,
  verifyGithubSignature,
} from "../src/githubWebhook.ts";
import * as workspace from "../src/workspace.ts";

describe("verifyGithubSignature", () => {
  const secret = "test-secret";
  const body = Buffer.from('{"zen":"test"}');

  it("accepts a valid sha256 HMAC", () => {
    const sig = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    expect(
      verifyGithubSignature({
        rawBody: body,
        signatureHeader: sig,
        secret,
      }),
    ).toBe(true);
  });

  it("rejects wrong secret or malformed header", () => {
    const sig = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    expect(
      verifyGithubSignature({
        rawBody: body,
        signatureHeader: sig,
        secret: "other",
      }),
    ).toBe(false);
    expect(
      verifyGithubSignature({
        rawBody: body,
        signatureHeader: "sha1=deadbeef",
        secret,
      }),
    ).toBe(false);
  });
});

describe("handleGithubWebhookEvent routing", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("handles ping without sending", async () => {
    const send = vi.fn();
    const result = await handleGithubWebhookEvent({
      eventName: "ping",
      payload: {},
      send,
    });
    expect(result).toEqual({ handled: true, detail: "pong" });
    expect(send).not.toHaveBeenCalled();
  });

  it("routes labeled issues to worker/ticket.received with owner/repo#N", async () => {
    vi.spyOn(workspace, "isAcceptingWork").mockResolvedValue(true);
    vi.spyOn(workspace, "getEffectiveSettings").mockResolvedValue({
      trackerLabel: "agent",
      codingRepoUrl: "",
    } as Awaited<ReturnType<typeof workspace.getEffectiveSettings>>);

    const send = vi.fn(async () => ({ ids: ["evt-1"] }));
    const result = await handleGithubWebhookEvent({
      eventName: "issues",
      payload: {
        action: "labeled",
        label: { name: "agent" },
        repository: { full_name: "acme/widget" },
        issue: {
          number: 9,
          state: "open",
          title: "Fix widget",
          body: "Details",
          html_url: "https://github.com/acme/widget/issues/9",
          labels: [{ name: "agent" }],
        },
      },
      send,
    });

    expect(result.handled).toBe(true);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "worker/ticket.received",
        data: expect.objectContaining({
          ticketId: "acme/widget#9",
          repoUrl: expect.stringContaining("acme/widget"),
        }),
      }),
    );
  });

  it("accepts labeled issues from any repository (multi-repo)", async () => {
    vi.spyOn(workspace, "isAcceptingWork").mockResolvedValue(true);
    vi.spyOn(workspace, "getEffectiveSettings").mockResolvedValue({
      trackerLabel: "agent",
      codingRepoUrl: "",
    } as Awaited<ReturnType<typeof workspace.getEffectiveSettings>>);

    const send = vi.fn(async () => ({ ids: ["evt-2"] }));
    const result = await handleGithubWebhookEvent({
      eventName: "issues",
      payload: {
        action: "labeled",
        label: { name: "agent" },
        repository: { full_name: "other/repo" },
        issue: {
          number: 1,
          state: "open",
          title: "Cross repo",
          body: "",
          html_url: "https://github.com/other/repo/issues/1",
          labels: [{ name: "agent" }],
        },
      },
      send,
    });

    expect(result.handled).toBe(true);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ ticketId: "other/repo#1" }),
      }),
    );
  });

  it("skips when workspace is not running", async () => {
    vi.spyOn(workspace, "isAcceptingWork").mockResolvedValue(false);
    const send = vi.fn();
    const result = await handleGithubWebhookEvent({
      eventName: "issues",
      payload: { action: "opened" },
      send,
    });
    expect(result).toEqual({
      handled: true,
      detail: "skipped_not_running",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("ignores unknown events", async () => {
    vi.spyOn(workspace, "isAcceptingWork").mockResolvedValue(true);
    vi.spyOn(workspace, "getEffectiveSettings").mockResolvedValue({
      trackerLabel: "agent",
      codingRepoUrl: "",
    } as Awaited<ReturnType<typeof workspace.getEffectiveSettings>>);

    const result = await handleGithubWebhookEvent({
      eventName: "star",
      payload: {},
      send: vi.fn(),
    });
    expect(result.handled).toBe(false);
    expect(result.detail).toMatch(/ignored event star/);
  });
});
