/**
 * Structured console logs for the control plane.
 * Shape: [time] LEVEL scope — message {optional data}
 * LOG_LEVEL=debug|info|warn|error (default info).
 */

type Level = "debug" | "info" | "warn" | "error";

const RANK: Record<Level, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function minRank(): number {
  const raw = (process.env.LOG_LEVEL ?? "info").trim().toLowerCase();
  if (raw in RANK) return RANK[raw as Level];
  return RANK.info;
}

function time(): string {
  return new Date().toLocaleTimeString("en-GB", { hour12: false });
}

function write(
  level: Level,
  scope: string,
  message: string,
  data?: Record<string, unknown>,
) {
  if (RANK[level] < minRank()) return;
  const prefix = `[${time()}] ${level.toUpperCase()} ${scope}`;
  if (data && Object.keys(data).length > 0) {
    console.log(`${prefix} — ${message}`, data);
  } else {
    console.log(`${prefix} — ${message}`);
  }
}

export const log = {
  debug(scope: string, message: string, data?: Record<string, unknown>) {
    if (data) write("debug", scope, message, data);
    else write("debug", scope, message);
  },
  info(scope: string, message: string, data?: Record<string, unknown>) {
    if (data) write("info", scope, message, data);
    else write("info", scope, message);
  },
  warn(scope: string, message: string, data?: Record<string, unknown>) {
    if (data) write("warn", scope, message, data);
    else write("warn", scope, message);
  },
  error(scope: string, message: string, data?: Record<string, unknown>) {
    if (data) write("error", scope, message, data);
    else write("error", scope, message);
  },
};
