import { inngest } from "./client.ts";
import { sendMorningBriefing } from "./briefing.ts";
import { MORNING_BRIEFING_CRON } from "./factorySchedule.ts";
import { memory } from "./memory.ts";
import { loadPlugs } from "./plugs.ts";

/** Weekday morning digest via NotifierPort. Id already matches `{area}-{action}`. */
export const morningBriefing = inngest.createFunction(
  {
    id: "morning-briefing",
    triggers: [{ cron: MORNING_BRIEFING_CRON }],
  },
  async ({ step }) => {
    await step.run("send-briefing", async () => {
      const { notifier } = await loadPlugs();
      await sendMorningBriefing({ memory, notifier });
    });
    return { ok: true };
  },
);
