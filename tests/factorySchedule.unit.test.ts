import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { formatBriefReplyHtml } from "../src/briefFollowUpCompose.ts";
import { answerFactoryInfo, FACTORY_SCHEDULE, readAgentsSection } from "../src/factorySchedule.ts";
import { HEALTH_CRON } from "../src/healthWorker.ts";
import { IMPROVEMENT_CRON } from "../src/improvementWorker.ts";

describe("factory info without a model", () => {
  it("answers the overnight schedule from the same crons the workers use", async () => {
    const health = FACTORY_SCHEDULE.find((row) => row.id === "health-nightly");
    const improvement = FACTORY_SCHEDULE.find((row) => row.id === "improvement-cycle");
    expect(health?.cron).toBe(HEALTH_CRON);
    expect(improvement?.cron).toBe(IMPROVEMENT_CRON);

    const reply = await answerFactoryInfo({
      text: "Which ones will run overnight?",
    });
    expect(reply).toMatch(/03:00/);
    expect(reply).toMatch(/04:00/);
    expect(reply).toContain("*/5 * * * *");
    expect(reply).not.toBe("Times are UTC.");
    expect(reply).not.toMatch(/I'll check/);
    const shown = formatBriefReplyHtml(reply!);
    expect(shown).toContain("<b>Overnight</b>");
    expect(shown).toContain("<b>03:00 UTC every day</b>");
    expect(shown).toContain("<code>0 3 * * *</code>");
    expect(shown).toContain("<blockquote>");
    expect(shown).toMatch(/04:00/);
    expect(shown).toContain("*/5 * * * *");
    expect(shown).not.toContain("Then •");

    const routines = await answerFactoryInfo({
      text: "I need information about routines",
    });
    expect(routines).toMatch(/review/i);
    expect(routines).toMatch(/03:00/);
    expect(routines).toMatch(/08:00/);
    const map = await readFile(new URL("../AGENTS.md", import.meta.url), "utf8");
    for (const row of FACTORY_SCHEDULE) {
      expect(map).toContain(row.cron);
    }
    expect(await readAgentsSection("Brain")).toMatch(/notifier/i);
  });

  it("leaves action requests to the manager", async () => {
    expect(await answerFactoryInfo({ text: "resume the paused job" })).toBeNull();
    expect(await answerFactoryInfo({ text: "I can override so start it anyway" })).toBeNull();
    expect(
      await answerFactoryInfo({
        text: "What are the routines planned to run from now until 10 am tomorrow morning?",
      }),
    ).toMatch(/03:00/);
  });
});
