import express from "express";
import { describe, expect, it } from "vitest";
import { mountOperatorRoutes } from "../src/operatorApi.ts";
import {
  DEFAULT_SIGNUP_SETTINGS,
  formatSignupSettingsLine,
  loadSignupSettings,
  SIGNUP_SETTINGS_LABEL,
} from "../src/signupSettings.ts";
import { withIsolatedData } from "./helpers.ts";

async function withOperatorApp<T>(
  fn: (base: string) => Promise<T>,
): Promise<T> {
  return withIsolatedData(async () => {
    const app = express();
    app.use(express.json());
    mountOperatorRoutes(app);
    const server = await new Promise<import("node:http").Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") {
      server.close();
      throw new Error("expected TCP listen address");
    }
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      return await fn(base);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
}

describe("operator signup settings surface", () => {
  it("status payload includes signup settings from the helper", async () => {
    await withOperatorApp(async (base) => {
      const res = await fetch(`${base}/api/operator/status`);
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        ok: boolean;
        signupSettings: typeof DEFAULT_SIGNUP_SETTINGS;
        signupSettingsLine: string;
        signupSettingsLabel: string;
      };
      expect(data.ok).toBe(true);
      expect(data.signupSettings).toEqual(DEFAULT_SIGNUP_SETTINGS);
      expect(data.signupSettingsLabel).toBe(SIGNUP_SETTINGS_LABEL);
      expect(data.signupSettingsLine).toBe(
        formatSignupSettingsLine(DEFAULT_SIGNUP_SETTINGS),
      );
    });
  });

  it("PUT validates via saveSignupSettings and GET reads back", async () => {
    await withOperatorApp(async (base) => {
      const next = {
        enabled: true,
        requireEmailVerify: true,
        defaultPlanId: "pro",
      };
      const put = await fetch(`${base}/api/operator/signup-settings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
      expect(put.status).toBe(200);
      const putBody = (await put.json()) as {
        ok: boolean;
        signupSettings: typeof next;
        signupSettingsLine: string;
      };
      expect(putBody.ok).toBe(true);
      expect(putBody.signupSettings).toEqual(next);
      expect(putBody.signupSettingsLine).toBe(formatSignupSettingsLine(next));
      await expect(loadSignupSettings()).resolves.toEqual(next);

      const get = await fetch(`${base}/api/operator/signup-settings`);
      expect(get.status).toBe(200);
      const getBody = (await get.json()) as { signupSettings: typeof next };
      expect(getBody.signupSettings).toEqual(next);

      const bad = await fetch(`${base}/api/operator/signup-settings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      });
      expect(bad.status).toBe(400);
      await expect(loadSignupSettings()).resolves.toEqual(next);
    });
  });

  it("HTML includes the signup settings section", async () => {
    await withOperatorApp(async (base) => {
      const res = await fetch(`${base}/`);
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain("signup settings");
      expect(html).toContain('id="signupSettingsForm"');
      expect(html).toContain("requireEmailVerify");
      expect(html).toContain("defaultPlanId");
      expect(html).toContain("/api/operator/signup-settings");
    });
  });
});
