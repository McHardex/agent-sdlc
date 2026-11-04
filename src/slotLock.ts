/**
 * Serialize coder-slot claims inside one plane process.
 * Inngest may run many ticket-workers concurrently; memory read→write
 * without a lock lets every worker see free slots and all start agents.
 */

let tail: Promise<unknown> = Promise.resolve();

/** Run `fn` exclusively for slot acquisition (release before coding). */
export function withCoderSlotLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = tail.then(fn, fn);
  tail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
