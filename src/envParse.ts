/** Parse a positive integer from env; invalid/missing → fallback. */
export function parseEnvPositiveInt(
  raw: string | undefined,
  fallback: number,
): number {
  const trimmed = raw?.trim();
  if (!trimmed) return fallback;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.round(n);
}
