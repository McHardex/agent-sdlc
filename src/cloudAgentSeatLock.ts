/**
 * Cloud Agent seat lock — a limited number of seats for Cloud Agents
 * running at once, like chairs at a table. Serialize seat claims inside
 * one plane process so concurrent workers cannot all see free seats and start.
 */

let tail: Promise<unknown> = Promise.resolve();

/** Run `fn` exclusively for seat acquisition (release before coding). */
export function withCloudAgentSeatLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = tail.then(fn, fn);
  tail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
