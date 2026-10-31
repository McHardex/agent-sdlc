/**
 * Live TypeSafe Jev smoke — needs JEV_API_KEY from console.typesafe.ai.
 * Run: npx tsx src/smoke-jev-live.ts
 */
import "dotenv/config";
import { canUseJevAi, createJevAi } from "./jevAi.ts";
import { loadPlugs } from "./plugs.ts";

if (!canUseJevAi()) {
  console.error("FAIL: JEV_API_KEY unset (TypeSafe console API key)");
  process.exit(1);
}

const plugs = await loadPlugs();
console.log("plugs jev keyed", canUseJevAi() && process.env.JEV_MODE !== "rules");

const jev = createJevAi();
const cases = [
  "Should we use red or blue for the button?",
  "Change the homepage title to Hello from manager",
  "lgtm thanks",
  "Please rename the env key so it is clearer",
];

try {
  for (const text of cases) {
    const c = await jev.classify({ text });
    console.log("classify", {
      text,
      label: c.label,
      priority: c.priority,
      confidence: c.confidence,
    });
  }

  for (const outcome of [
    "pr_opened",
    "needs_you",
    "paused_budget",
    "queued",
    "review_addressed",
  ] as const) {
    const action = await jev.shouldNotify({ outcome });
    console.log("notify", { outcome, action });
  }

  const viaPlugs = await plugs.jev.classify({
    text: "Add a STATUS.md file at the repo root",
  });
  console.log("via loadPlugs()", viaPlugs);
  console.log("PASS live Jev smoke");
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  if (/401|authentication|Invalid API key/i.test(message)) {
    console.error(
      "FAIL: JEV_API_KEY rejected by TypeSafe.\n" +
        "Use an Active key from https://console.typesafe.ai (API Keys),\n" +
        "set JEV_API_KEY=apikey_… in .env (no quotes).",
    );
    process.exit(1);
  }
  throw error;
}
