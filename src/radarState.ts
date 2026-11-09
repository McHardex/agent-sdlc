/**
 * This week's radar notes for the active workspace.
 * Dev and production each keep their own file.
 */
import path from "node:path";
import { readJsonFileOrNull, writeJsonAtomic } from "./jsonFile.ts";
import { isVerifiedHeadline, type RadarHeadline } from "./radar.ts";
import { getActive, workspaceDir } from "./workspace.ts";

async function file(): Promise<string> {
  const { workspaceId } = await getActive();
  return path.join(workspaceDir(workspaceId), "radar.json");
}

export async function loadRadar(): Promise<RadarHeadline[]> {
  const data = await readJsonFileOrNull<{ headlines?: RadarHeadline[] }>(await file());
  return Array.isArray(data?.headlines) ? data.headlines.filter(isVerifiedHeadline) : [];
}

export async function saveRadar(headlines: RadarHeadline[]): Promise<void> {
  await writeJsonAtomic(await file(), { headlines: headlines.filter(isVerifiedHeadline) });
}
