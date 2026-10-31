/** On-demand morning briefing (same digest the 8am cron sends). */
import "dotenv/config";
import { sendMorningBriefing } from "./briefing.ts";
import { memory } from "./memory.ts";
import { loadPlugs } from "./plugs.ts";

const { notifier } = await loadPlugs();
await sendMorningBriefing({ memory, notifier });
