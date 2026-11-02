/**
 * Operator spend digest — schema and validation only (GH-59 layer 1).
 * Store/helper and operator surface land in later stack layers.
 */
import { z } from "zod";

export const SpendDigestTicketSchema = z.object({
  ticketId: z.string().trim().min(1, "ticketId is required"),
  usd: z.number().finite().nonnegative(),
});

export type SpendDigestTicket = z.infer<typeof SpendDigestTicketSchema>;

export const SpendDigestSchema = z.object({
  dayUsd: z.number().finite().nonnegative(),
  topTickets: z.array(SpendDigestTicketSchema),
  /** One-line health hint for operators. */
  hint: z.string().trim().min(1, "hint is required").max(240, "hint is too long"),
});

export type SpendDigest = z.infer<typeof SpendDigestSchema>;

/** Parse and validate a spend digest; throws ZodError on invalid input. */
export function parseSpendDigest(input: unknown): SpendDigest {
  return SpendDigestSchema.parse(input);
}

/** Non-throwing validate; returns success + data or error. */
export function safeParseSpendDigest(input: unknown) {
  return SpendDigestSchema.safeParse(input);
}

/** Type guard for SpendDigest. */
export function isValidSpendDigest(input: unknown): input is SpendDigest {
  return SpendDigestSchema.safeParse(input).success;
}
