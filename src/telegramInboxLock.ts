/**
 * Cross-process exclusive lock so only one getUpdates poller runs per data root.
 * Competing pollers cause Telegram 409 and silent dead inbound chat.
 */
import fs from "node:fs";
import path from "node:path";
import { dataRoot } from "./workspace.ts";
import { log } from "./log.ts";

const LOCK_NAME = "telegram-inbox.lock";

function lockPath(): string {
  return path.join(dataRoot(), LOCK_NAME);
}

function pidAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Returns true if this process now owns the inbox lock. */
export function tryAcquireTelegramInboxLock(): boolean {
  const file = lockPath();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  } catch {
    /* ignore */
  }

  // Steal stale lock from a dead pid.
  try {
    if (fs.existsSync(file)) {
      const raw = fs.readFileSync(file, "utf8");
      const pid = Number(String(raw).split("\n")[0]);
      if (pid === process.pid) return true;
      if (pidAlive(pid)) {
        log.warn("telegram-inbox", "Inbox lock held by another live process", {
          pid,
          file,
        });
        return false;
      }
      fs.unlinkSync(file);
    }
  } catch {
    /* race — fall through to exclusive create */
  }

  try {
    const fd = fs.openSync(file, "wx");
    fs.writeFileSync(fd, `${process.pid}\n${Date.now()}\n`);
    fs.closeSync(fd);
    process.on("exit", () => {
      try {
        const cur = fs.readFileSync(file, "utf8");
        if (Number(cur.split("\n")[0]) === process.pid) fs.unlinkSync(file);
      } catch {
        /* ignore */
      }
    });
    return true;
  } catch {
    log.warn("telegram-inbox", "Could not acquire inbox lock — another poller won", {
      file,
    });
    return false;
  }
}
