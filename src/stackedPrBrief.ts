/**
 * Coder brief + PR body requirements for one stack layer.
 */
import {
  stackedPrBranchSuffixGuidance,
  stackedPrPositionLabel,
  type StackedPrLayer,
  type StackedPrManifest,
} from "./stackedPrs.ts";

export function formatStackedPrLayerTask(input: {
  stack: StackedPrManifest;
  layer: StackedPrLayer;
  /** Previous layer PR URL when building on top of it. */
  parentPrUrl?: string;
  parentBranch?: string;
}): string {
  const { stack, layer } = input;
  const pos = stackedPrPositionLabel(stack, layer.index);
  const next = stack.layers.find((l) => l.index === layer.index + 1);

  return [
    `# Stacked delivery — ${pos}`,
    "",
    `Parent ticket: ${stack.ticketId}`,
    `Layer ${layer.index} of ${stack.layers.length}: ${layer.title}`,
    "",
    "## This layer (atomic — reviewable alone)",
    layer.scope,
    "",
    "## Acceptance for this layer",
    layer.acceptance,
    "",
    "## Hard rules",
    "- This PR must compile and keep existing CI green on its own (Green CI rule).",
    "- Do not leave the repo half-broken for a later layer.",
    "- Keep related changes together; do not spit unrelated file groups.",
    stackedPrBranchSuffixGuidance(layer.index),
    input.parentBranch
      ? `- Base this work on branch \`${input.parentBranch}\` (previous stack layer).`
      : "- Base on the repo default branch (this is the stack base).",
    input.parentPrUrl ? `- Previous layer PR: ${input.parentPrUrl}` : "",
    "",
    "## PR description must include",
    `- Header: Feature ${stack.ticketId} · Layer ${layer.index} of ${stack.layers.length} — review this before layer ${layer.index + 1}`,
    `- What this layer completes: ${layer.title}`,
    next
      ? `- What this layer deliberately does NOT include (next): ${next.title}`
      : "- This is the final layer of the stack.",
    `- Fixes ${stack.ticketId} only if this is the final layer; otherwise reference the parent issue without closing it until the last layer.`,
    "",
    "## Full original ticket (context only — do not implement out of scope)",
    stack.sourceText.trim().slice(0, 4000),
  ]
    .filter(Boolean)
    .join("\n");
}
