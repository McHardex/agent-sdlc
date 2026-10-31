/**
 * Hermetic proof: createJevAi maps decide() answers onto JevPort.
 * Live call only when JEV_API_KEY is set and JEV_LIVE=1 (optional).
 */
import { createJevAi, canUseJevAi } from "./jevAi.ts";
import { loadPlugs } from "./plugs.ts";

const fakeDecide = (async ({ state, questions }: {
  state: unknown;
  questions: Record<string, { type: string }>;
}) => {
  const text = typeof state === "string" ? state : JSON.stringify(state);
  if ("label" in questions) {
    const needsYou = text.includes("?");
    const noise = text.toLowerCase().includes("lgtm");
    const label = needsYou ? "needs_you" : noise ? "noise" : "ready_to_code";
    const priority = needsYou ? "P0" : noise ? "P2" : "P1";
    return {
      answers: {
        label: {
          type: "choice" as const,
          choice: label,
          probabilities: { ready_to_code: 0.1, needs_you: 0.1, noise: 0.1, [label]: 0.9 },
        },
        priority: {
          type: "choice" as const,
          choice: priority,
          probabilities: { P0: 0.1, P1: 0.1, P2: 0.1, [priority]: 0.9 },
        },
      },
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      warnings: [],
      rounding: undefined,
      providerMetadata: undefined,
      response: { timestamp: new Date(), modelId: "fake-jev" },
    };
  }

  const outcome = (state as { outcome?: string }).outcome;
  const action =
    outcome === "pr_opened" || outcome === "needs_you"
      ? "now"
      : outcome === "queued"
        ? "digest"
        : "silent";

  return {
    answers: {
      action: {
        type: "choice" as const,
        choice: action,
        probabilities: { now: 0.1, digest: 0.1, silent: 0.1, [action]: 0.9 },
      },
    },
    usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    warnings: [],
    rounding: undefined,
    providerMetadata: undefined,
    response: { timestamp: new Date(), modelId: "fake-jev" },
  };
}) as unknown as typeof import("ai").experimental_decide;

const jev = createJevAi({ decideImpl: fakeDecide });

const ask = await jev.classify({ text: "Which color should we use?" });
const ready = await jev.classify({ text: "Change the homepage title" });
const nit = await jev.classify({ text: "lgtm" });
const ping = await jev.shouldNotify({ outcome: "pr_opened" });
const quiet = await jev.shouldNotify({ outcome: "paused_budget" });

console.log({ ask, ready, nit, ping, quiet, canUseJevAi: canUseJevAi() });

const plugs = loadPlugs();
console.log(
  "plugs.jev is",
  canUseJevAi() && process.env.JEV_MODE !== "rules" ? "real-or-keyed" : "rules-stand-in",
);

const ok =
  ask.label === "needs_you" &&
  ask.priority === "P0" &&
  ready.label === "ready_to_code" &&
  nit.label === "noise" &&
  ping === "now" &&
  quiet === "silent" &&
  Boolean(plugs.jev.classify) &&
  Boolean(plugs.jev.shouldNotify);

if (!ok) {
  console.error("FAIL");
  process.exit(1);
}

const savedJevKey = process.env.JEV_API_KEY;
const savedGatewayKey = process.env.AI_GATEWAY_API_KEY;
delete process.env.JEV_API_KEY;
delete process.env.AI_GATEWAY_API_KEY;
const offWithoutKey = canUseJevAi() === false;
process.env.AI_GATEWAY_API_KEY = "old-gateway-key";
const ignoresOldName = canUseJevAi() === false;
process.env.JEV_API_KEY = "jev-key";
const onWithJevKey = canUseJevAi() === true;
await jev.classify({ text: "Change the homepage title" });
const copiedForGateway = process.env.AI_GATEWAY_API_KEY === "jev-key";
if (savedJevKey === undefined) delete process.env.JEV_API_KEY;
else process.env.JEV_API_KEY = savedJevKey;
if (savedGatewayKey === undefined) delete process.env.AI_GATEWAY_API_KEY;
else process.env.AI_GATEWAY_API_KEY = savedGatewayKey;

if (!offWithoutKey || !ignoresOldName || !onWithJevKey || !copiedForGateway) {
  console.error("FAIL jev key name", {
    offWithoutKey,
    ignoresOldName,
    onWithJevKey,
    copiedForGateway,
  });
  process.exit(1);
}

console.log("jev key name", {
  offWithoutKey,
  ignoresOldName,
  onWithJevKey,
  copiedForGateway,
});
console.log("PASS");

if (canUseJevAi() && process.env.JEV_LIVE === "1") {
  const live = createJevAi();
  const liveAsk = await live.classify({
    text: "Should we use red or blue for the button?",
  });
  console.log("LIVE classify", liveAsk);
}
