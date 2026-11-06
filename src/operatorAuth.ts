import type { NextFunction, Request, Response } from "express";
import { log } from "./log.ts";

export function resolveOperatorApiToken(): string {
  return (
    process.env.OPERATOR_API_TOKEN?.trim() ||
    process.env.OPERATOR_TOKEN?.trim() ||
    ""
  );
}

export function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  return h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]";
}

export function warnIfOperatorExposedWithoutToken(bindHost: string): void {
  const token = resolveOperatorApiToken();
  if (token || isLoopbackHost(bindHost)) return;
  log.warn(
    "operator",
    "Operator API listening on a non-loopback address without OPERATOR_API_TOKEN — set a token before exposing via tunnel or public host",
    { bindHost },
  );
}

function tokenFromRequest(req: Request): string {
  const auth = req.header("authorization")?.trim() ?? "";
  if (/^bearer\s+/i.test(auth)) {
    return auth.replace(/^bearer\s+/i, "").trim();
  }
  return req.header("x-operator-token")?.trim() ?? "";
}

/**
 * When OPERATOR_API_TOKEN / OPERATOR_TOKEN is set, require Bearer or X-Operator-Token.
 * GET /api/operator/status stays open for health checks.
 */
export function requireOperatorAuthUnlessHealth(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const expected = resolveOperatorApiToken();
  if (!expected) {
    next();
    return;
  }
  const urlPath = req.originalUrl.split("?")[0] ?? req.path;
  const isOperatorHealth =
    req.method === "GET" &&
    (urlPath === "/api/operator/status" || req.path === "/status");
  if (isOperatorHealth) {
    next();
    return;
  }
  const got = tokenFromRequest(req);
  if (got && got === expected) {
    next();
    return;
  }
  res.status(401).json({ ok: false, error: "operator auth required" });
}
