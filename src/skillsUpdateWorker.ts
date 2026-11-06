import { inngest } from "./client.ts";
import { loadPlugs } from "./plugs.ts";
import { runFactorySkillsCheck } from "./skillsUpdate.ts";
import { log } from "./log.ts";

/**
 * ~Monthly Matt skills bump check; interval guard inside runFactorySkillsCheck enforces ~60d.
 * Inngest id: `{area}-{action}` kebab-case — renaming requires Cloud re-sync.
 */
export const skillsUpdateWorker = inngest.createFunction(
  {
    id: "skills-update",
    triggers: [{ cron: "0 9 1 * *" }],
  },
  async ({ step }) => {
    const result = await step.run("check-matt-skills", async () => {
      const { notifier } = await loadPlugs();
      return runFactorySkillsCheck({ notifier });
    });
    log.info("skills-update", "Skills update cron done", result);
    return result;
  },
);
