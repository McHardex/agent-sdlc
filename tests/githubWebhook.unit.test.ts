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

  it("routes labeled issues to worker/ticket.received when accepting work", async () => {
    vi.spyOn(workspace, "isAcceptingWork").mockResolvedValue(true);
    vi.spyOn(workspace, "getEffectiveSettings").mockResolvedValue({
      trackerLabel: "agent",
      codingRepoUrl: "https://github.com/acme/widget.git",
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
          ticketId: "GH-9",
          repoUrl: expect.stringContaining("acme/widget"),
        }),
      }),
    );
  });

  it("ignores issue webhooks when repository is not workspace codingRepoUrl", async () => {
    vi.spyOn(workspace, "isAcceptingWork").mockResolvedValue(true);
    vi.spyOn(workspace, "getEffectiveSettings").mockResolvedValue({
      trackerLabel: "agent",
      codingRepoUrl: "https://github.com/acme/widget.git",
    } as Awaited<ReturnType<typeof workspace.getEffectiveSettings>>);

    const send = vi.fn();
    const result = await handleGithubWebhookEvent({
      eventName: "issues",
      payload: {
        action: "labeled",
        label: { name: "agent" },
        repository: { full_name: "evil/other" },
        issue: {
          number: 1,
          state: "open",
          title: "Nope",
          body: "",
          html_url: "https://github.com/evil/other/issues/1",
          labels: [{ name: "agent" }],
        },
      },
      send,
    });

    expect(result.handled).toBe(true);
    expect(result.detail).toMatch(/skipped_wrong_repo/);
    expect(send).not.toHaveBeenCalled();
  });

  it("ignores issue webhooks when codingRepoUrl is unset", async () => {
    vi.spyOn(workspace, "isAcceptingWork").mockResolvedValue(true);
    vi.spyOn(workspace, "getEffectiveSettings").mockResolvedValue({
      trackerLabel: "agent",
      codingRepoUrl: "",
    } as Awaited<ReturnType<typeof workspace.getEffectiveSettings>>);

    const send = vi.fn();
    const result = await handleGithubWebhookEvent({
      eventName: "issues",
      payload: {
        action: "opened",
        repository: { full_name: "acme/widget" },
        issue: {
          number: 2,
          state: "open",
          title: "Hi",
          body: "",
          labels: [{ name: "agent" }],
        },
      },
      send,
    });

    expect(result).toEqual({
      handled: true,
      detail: "skipped_no_coding_repo",
    });
    expect(send).not.toHaveBeenCalled();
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

  it("ignores review webhooks from repos other than workspace codingRepoUrl", async () => {
    vi.spyOn(workspace, "isAcceptingWork").mockResolvedValue(true);
    vi.spyOn(workspace, "getEffectiveSettings").mockResolvedValue({
      trackerLabel: "agent",
      codingRepoUrl: "https://github.com/acme/widget.git",
    } as Awaited<ReturnType<typeof workspace.getEffectiveSettings>>);

    const send = vi.fn();
    const result = await handleGithubWebhookEvent({
      eventName: "issue_comment",
      payload: {
        action: "created",
        repository: { full_name: "evil/other" },
        issue: {
          number: 3,
          html_url: "https://github.com/evil/other/pull/3",
          pull_request: {},
        },
        comment: { id: 99, body: "fix this", user: { login: "human" } },
      },
      send,
    });

    expect(result.handled).toBe(true);
    expect(result.detail).toMatch(/skipped_wrong_repo/);
    expect(send).not.toHaveBeenCalled();
  });

  it("ignores unknown events", async () => {
    vi.spyOn(workspace, "isAcceptingWork").mockResolvedValue(true);
    vi.spyOn(workspace, "getEffectiveSettings").mockResolvedValue({
      trackerLabel: "agent",
      codingRepoUrl: "https://github.com/acme/widget.git",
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
