/**
 * Weekly trend read. Friday 07:00, same clock as the other crons.
 * The list stays until the next read that reaches a feed: Friday 07:00, or Fetch now.
 * It does not message anyone and it does not open an improvement card.
 */
import { inngest } from "./client.ts";
import { log } from "./log.ts";
import { recordJournal } from "./journal.ts";
import { collectRadar } from "./radarFetch.ts";
import { saveRadar } from "./radarState.ts";
import { RADAR_CRON } from "./factorySchedule.ts";

export { RADAR_CRON } from "./factorySchedule.ts";

type RadarReadResult = { listed: number; sourcesOk: number; kept: boolean };

let inflight: Promise<RadarReadResult> | null = null;

async function readOnce(collect: typeof collectRadar): Promise<RadarReadResult> {
  const radar = await collect();
  const kept = radar.sourcesOk === 0;
  if (!kept) await saveRadar(radar.headlines);
  await recordJournal({
    kind: "radar_read",
    fields: { listed: radar.headlines.length, sourcesOk: radar.sourcesOk, kept },
  });
  log.info("radar", "Trend read finished", {
    listed: radar.headlines.length,
    sourcesOk: radar.sourcesOk,
    kept,
  });
  return { listed: radar.headlines.length, sourcesOk: radar.sourcesOk, kept };
}

/** Friday cron and the Trends button share one read, so two clicks cannot overwrite each other. */
export function runRadarRead(collect: typeof collectRadar = collectRadar): Promise<RadarReadResult> {
  if (inflight) return inflight;
  const run = readOnce(collect).finally(() => {
    if (inflight === run) inflight = null;
  });
  inflight = run;
  return run;
}

export const radarWorker = inngest.createFunction(
  {
    id: "radar-read",
    triggers: [{ cron: RADAR_CRON }],
  },
  async ({ step }) => step.run("radar-read", () => runRadarRead()),
);
