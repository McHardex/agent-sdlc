/**
 * Canonical Cursor Cloud Agent UI URL.
 * Prefer API-provided agentUrl; otherwise build from agent id (bc-…).
 */
export function cloudAgentUrlFromId(agentId: string): string {
  const id = agentId.trim();
  if (!id) throw new Error("cloudAgentUrlFromId requires a non-empty agentId");
  return `https://cursor.com/agents/${id}`;
}

export function resolveCloudAgentUrl(input: {
  agentUrl?: string | null;
  agentId?: string | null;
}): string | undefined {
  const fromApi = input.agentUrl?.trim();
  if (fromApi && /^https?:\/\//i.test(fromApi)) return fromApi;
  const id = input.agentId?.trim();
  if (id) return cloudAgentUrlFromId(id);
  return undefined;
}
