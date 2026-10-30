import type { ClassifierPort, CoderPort } from "./ports.ts";
import { notifier } from "./notifier.ts";
import { fakeStartTaskResult } from "./demoHelpers.ts";

const classifier: ClassifierPort = {
  async classify({ text }) {
    const lower = text.toLowerCase();
    if (lower.includes("?")) {
      return { label: "needs_you", priority: "P0", confidence: 0.85 };
    }
    if (lower.includes("nit:") || lower.includes("lgtm")) {
      return { label: "noise", priority: "P2", confidence: 0.8 };
    }
    return { label: "ready_to_code", priority: "P1", confidence: 0.9 };
  },
};

const coder: CoderPort = {
  async startTask({ task }) {
    return fakeStartTaskResult({ task });
  },
  async followUp({ comment }) {
    console.log("followUp called:", comment);
    return { pushed: true as const };
  },
};

async function handleReview(comment: string) {
  const decision = await classifier.classify({ text: comment });

  if (decision.label === "needs_you") {
    await notifier.notify({
      title: "I need a decision from you",
      body: `Review needs input: ${comment}`,
    });
    return { status: "needs_you", decision };
  }

  if (decision.label !== "ready_to_code") {
    return { status: "ignored_noise", decision };
  }

  await coder.followUp({
    repoUrl: "https://github.com/housinganywhere/agent-sdlc-sandbox.git",
    branch: "agent/demo",
    comment,
  });
  return { status: "followed_up", decision };
}

console.log("question", await handleReview("Should we use red or blue?"));
console.log("nit", await handleReview("nit: typo in comment"));
console.log(
  "actionable",
  await handleReview("Please mention this was a review follow-up."),
);
