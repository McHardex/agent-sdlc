import { inngest } from "./client.ts";
import { sendMorningBriefing } from "./briefing.ts";
import { memory } from "./memory.ts";
import { loadPlugs } from "./plugs.ts";

export const morningBriefing = inngest.createFunction(
  {
    id: "morning-briefing",
    triggers: [{ cron: "0 8 * * 1-5" }],
  },
  async ({ step }) => {
    await step.run("send-briefing", async () => {
      const { notifier } = await loadPlugs();
      await sendMorningBriefing({ memory, notifier });
    });
    return { ok: true };
  },
);
