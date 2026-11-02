import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { describe, expect, it } from "vitest";
import { mountOperatorRoutes } from "../src/operatorApi.ts";
import { DEFAULT_SIGNUP_SETTINGS } from "../src/signupSettings.ts";
import { getSignupSettings } from "../src/signupSettingsStore.ts";
import { withIsolatedData } from "./helpers.ts";

async function withOperatorServer<T>(
  fn: (baseUrl: string) => Promise<T>,
): Promise<T> {
  const app = express();
  app.use(express.json());
  mountOperatorRoutes(app);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    return await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

describe("operator signup settings", () => {
  it("status payload includes signup settings defaults", async () => {
    await withIsolatedData(async () => {
      await withOperatorServer(async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/operator/status`);
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data.ok).toBe(true);
        expect(data.signupSettings).toEqual(DEFAULT_SIGNUP_SETTINGS);
      });
    });
  });

  it("GET /api/operator/signup-settings returns current settings", async () => {
    await withIsolatedData(async () => {
      await withOperatorServer(async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/operator/signup-settings`);
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data).toEqual({
          ok: true,
          signupSettings: DEFAULT_SIGNUP_SETTINGS,
        });
      });
    });
  });

  it("PUT persists valid signup settings end-to-end", async () => {
    await withIsolatedData(async () => {
      await withOperatorServer(async (baseUrl) => {
        const next = {
          enabled: true,
          requireEmailVerify: false,
          defaultPlanId: "pro",
        };
        const put = await fetch(`${baseUrl}/api/operator/signup-settings`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(next),
        });
        expect(put.status).toBe(200);
        const putBody = await put.json();
        expect(putBody).toEqual({ ok: true, signupSettings: next });

        const get = await fetch(`${baseUrl}/api/operator/signup-settings`);
        expect(await get.json()).toEqual({
          ok: true,
          signupSettings: next,
        });
        expect(await getSignupSettings()).toEqual(next);

        const status = await fetch(`${baseUrl}/api/operator/status`);
        const statusBody = await status.json();
        expect(statusBody.signupSettings).toEqual(next);
      });
    });
  });

  it("PUT rejects invalid signup settings without writing", async () => {
    await withIsolatedData(async () => {
      await withOperatorServer(async (baseUrl) => {
        const bad = await fetch(`${baseUrl}/api/operator/signup-settings`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            enabled: true,
            requireEmailVerify: true,
            defaultPlanId: "",
          }),
        });
        expect(bad.status).toBe(400);
        const body = await bad.json();
        expect(body.ok).toBe(false);
        expect(String(body.error)).toMatch(/defaultPlanId/i);
        expect(await getSignupSettings()).toEqual(DEFAULT_SIGNUP_SETTINGS);
      });
    });
  });

  it("operator HTML includes signup settings labels", async () => {
    await withIsolatedData(async () => {
      await withOperatorServer(async (baseUrl) => {
        const res = await fetch(`${baseUrl}/`);
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toContain("Signup settings");
        expect(html).toContain('name="enabled"');
        expect(html).toContain('name="requireEmailVerify"');
        expect(html).toContain('name="defaultPlanId"');
        expect(html).toContain("/api/operator/signup-settings");
      });
    });
  });
});
