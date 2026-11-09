/**
 * Alert the operator when GitHub webhooks are failing (F14).
 * Rate-limited so a secret mismatch does not spam Telegram.
 */
import { loadPlugs } from "./plugs.ts";
import { log } from "./log.ts";

const COOLDOWN_MS = 15 * 60_000;
let lastAlertAt = 0;

export async function alertWebhookFailure(reason: string): Promise<void> {
  const now = Date.now();
  if (now - lastAlertAt < COOLDOWN_MS) {
    log.info("github-webhook", "Webhook failure (alert suppressed)", {
      reason: reason.slice(0, 160),
    });
    return;
  }
  lastAlertAt = now;
  try {
    const { notifier } = await loadPlugs();
    await notifier.notify({
      title: "GitHub webhook failing",
      body: [
        reason,
        "",
        "Ticket Intake/reviews still work via on-demand intake and the 5m/4h polls, but you will not get instant webhooks until this is fixed.",
        "Check: tunnel URL, webhook secret on GitHub vs operator profile.",
      ].join("\n"),
    });
  } catch (error) {
    log.warn("github-webhook", "Could not notify about webhook failure", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Test helper — reset rate limit. */
export function resetWebhookAlertCooldown(): void {
  lastAlertAt = 0;
}
