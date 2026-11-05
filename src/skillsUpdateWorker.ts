import { inngest } from "./client.ts";
import { loadPlugs } from "./plugs.ts";
import { runFactorySkillsCheck } from "./skillsUpdate.ts";
import { log } from "./log.ts";

/** ~Monthly cron; interval guard inside runFactorySkillsCheck enforces ~60d. */
export const skillsUpdateWorker = inngest.createFunction(
  {
    id: "skills-update-check",
    triggers: [{ cron: "0 9 1 * *" }],
  },
  async ({ step }) => {
    const result = await step.run("check-matt-skills", async () => {
      const { notifier } = await loadPlugs();
      return runFactorySkillsCheck({ notifier });
    });
    log.info("skills-cron", "Skills update cron done", result);
    return result;
  },
);
