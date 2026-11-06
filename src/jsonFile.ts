import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { isENOENT } from "./fsErrors.ts";
import { log } from "./log.ts";

/**
 * Missing file → []. Corrupt JSON → log + throw (never pretend empty envelope).
 * Reads `{ [key]: T[] }` and returns the array field (or [] when absent).
 */
export async function readJsonEnvelopeOrEmpty<T>(
  file: string,
  key: string,
  context: { logTag: string; corruptError: string },
): Promise<T[]> {
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (err) {
    if (isENOENT(err)) return [];
    log.error(context.logTag, `Cannot read ${path.basename(file)}`, {
      file,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
  try {
    const data = JSON.parse(raw) as Record<string, T[] | undefined>;
    return data[key] ?? [];
  } catch (err) {
    log.error(context.logTag, context.corruptError, {
      file,
      error: err instanceof Error ? err.message : String(err),
    });
    throw new Error(`${context.corruptError}: ${file}`);
  }
}

/** Missing file → null. Corrupt JSON → log + throw (never pretend defaults). */
export async function readJsonFileOrNull<T>(file: string): Promise<T | null> {
  try {
    const raw = await readFile(file, "utf8");
    try {
      return JSON.parse(raw) as T;
    } catch (err) {
      log.error("jsonFile", "Corrupt JSON", {
        file,
        error: err instanceof Error ? err.message : String(err),
      });
      throw new Error(`Corrupt JSON: ${file}`);
    }
  } catch (err) {
    if (isENOENT(err)) return null;
    if (err instanceof Error && err.message.startsWith("Corrupt JSON:")) {
      throw err;
    }
    throw err;
  }
}

export async function writeJsonAtomic(file: string, data: unknown) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2));
  await rename(tmp, file);
}

/** Copy legacy flat file into workspace target once when target is missing. */
export async function migrateLegacyFileOnce(
  legacyPath: string,
  targetPath: string,
): Promise<void> {
  try {
    await readFile(targetPath);
    return;
  } catch {
    // fall through
  }
  try {
    const raw = await readFile(legacyPath, "utf8");
    await mkdir(path.dirname(targetPath), { recursive: true });
    await writeFile(targetPath, raw);
  } catch {
    // no legacy
  }
}
