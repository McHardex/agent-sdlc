import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  getTodaySpendUsd,
  migrateLegacyBudgetOnce,
} from "../src/budget.ts";
import {
  dataRoot,
  ensureDefaultWorkspace,
  workspaceBudgetPath,
} from "../src/workspace.ts";
import { withIsolatedData } from "./helpers.ts";

describe("budget ledger safety", () => {
  it("fail-closed when budget.json is corrupt (does not reset to zero)", async () => {
    await withIsolatedData(async () => {
      const ws = await ensureDefaultWorkspace();
      const file = workspaceBudgetPath(ws.id);
      await writeFile(
        file,
        JSON.stringify({
          day: new Date().toISOString().slice(0, 10),
          daySpendUsd: 99,
          month: new Date().toISOString().slice(0, 7),
          monthSpendUsd: 99,
          byVendor: {
            cursor: { daySpendUsd: 99, monthSpendUsd: 99 },
            typesafe: { daySpendUsd: 0, monthSpendUsd: 0 },
          },
          byTicket: {},
        }),
        "utf8",
      );
      await writeFile(file, "{ not-json", "utf8");

      const spend = await getTodaySpendUsd();
      expect(spend).toBeGreaterThan(1_000);
      const dir = path.dirname(file);
      const names = await readdir(dir);
      expect(names.some((n) => n.startsWith("budget.json.corrupt."))).toBe(
        true,
      );
      await expect(readFile(file, "utf8")).rejects.toMatchObject({
        code: "ENOENT",
      });
    });
  });

  it("migrateLegacyBudgetOnce copies flat .data/budget.json once", async () => {
    await withIsolatedData(async () => {
      const ws = await ensureDefaultWorkspace();
      const target = workspaceBudgetPath(ws.id);
      await mkdir(dataRoot(), { recursive: true });
      await writeFile(
        path.join(dataRoot(), "budget.json"),
        JSON.stringify({
          day: new Date().toISOString().slice(0, 10),
          daySpendUsd: 2.5,
          month: new Date().toISOString().slice(0, 7),
          monthSpendUsd: 2.5,
          byVendor: {
            cursor: { daySpendUsd: 2.5, monthSpendUsd: 2.5 },
            typesafe: { daySpendUsd: 0, monthSpendUsd: 0 },
          },
          byTicket: {},
        }),
        "utf8",
      );

      await migrateLegacyBudgetOnce(target);
      const raw = await readFile(target, "utf8");
      const parsed = JSON.parse(raw) as { daySpendUsd: number };
      expect(parsed.daySpendUsd).toBe(2.5);
    });
  });
});
