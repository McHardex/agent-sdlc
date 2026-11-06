/**
 * Optional ticket id for the current Judge call stack (AsyncLocalStorage).
 * runJob / processReview wrap work so TypeSafe spend can be attributed per ticket.
 */
import { AsyncLocalStorage } from "node:async_hooks";

const store = new AsyncLocalStorage<string | undefined>();

export function getJudgeSpendTicketId(): string | undefined {
  return store.getStore();
}

export function withJudgeSpendTicket<T>(
  ticketId: string | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  return store.run(ticketId, fn);
}
