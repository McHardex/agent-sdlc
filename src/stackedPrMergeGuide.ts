/**
 * Human merge guidance for GitHub native stacks — never auto-merge.
 */
import type { NotifierPort } from "./ports.ts";
import {
  loadStackedPrManifest,
  stackedPrPositionLabel,
  type StackedPrLayer,
  type StackedPrManifest,
} from "./stackedPrs.ts";
import { blocks, bold, bullet, code, esc, labeledUrl } from "./telegramFormat.ts";

export type StackedPrMergeGuide = {
  title: string;
  body: string;
  bodyIsHtml: true;
  readyPrefix: number[];
  waiting: number[];
};

function prNumFromUrl(prUrl?: string): string | undefined {
  const m = prUrl?.match(/\/pull\/(\d+)/);
  return m?.[1];
}

/** Plain-text stack facts for Manager LLM — no regex routing. */
export function summarizeStackedPrsForAsk(stacks: StackedPrManifest[]): string {
  if (stacks.length === 0) return "(no stacks on file)";
  return stacks
    .map((stack) => {
      const prefix = mergeableStackedPrPrefix(stack);
      const layers = [...stack.layers]
        .sort((a, b) => a.index - b.index)
        .map((l) => {
          const ready = prefix.some((p) => p.index === l.index);
          return [
            `  layer ${l.index}/${stack.layers.length}: ${l.status}`,
            l.branch ? `branch=${l.branch}` : null,
            l.prUrl ? `pr=${l.prUrl}` : null,
            ready ? "mergeable_prefix=yes" : null,
          ]
            .filter(Boolean)
            .join(" · ");
        });
      const prefixLabel = prefix.length
        ? prefix
            .map((l) => {
              const n = prNumFromUrl(l.prUrl);
              return n ? `layer ${l.index} PR #${n}` : `layer ${l.index}`;
            })
            .join(", ")
        : "none (need ci_green from the bottom)";
      const stackLabel = stack.githubStackedPrNumber
        ? `GitHub stack #${stack.githubStackedPrNumber}`
        : "GitHub stack not registered yet";
      return [
        `Stack ${stack.ticketId} · ${stackLabel} · repo=${stack.repoUrl}`,
        `Mergeable bottom-up prefix: ${prefixLabel}`,
        ...layers,
      ].join("\n");
    })
    .join("\n\n");
}

/** Pick the stack the human likely means (ticket hint, else first with open layers). */
export function pickStackedPrForGuide(
  stacks: StackedPrManifest[],
  ticketHint?: string,
): StackedPrManifest | undefined {
  if (stacks.length === 0) return undefined;
  if (ticketHint) {
    const hit = stacks.find(
      (s) => s.ticketId.toLowerCase() === ticketHint.toLowerCase(),
    );
    if (hit) return hit;
  }
  return (
    stacks.find((s) =>
      s.layers.some((l) =>
        ["pr_opened", "ci_green", "needs_review", "coding"].includes(l.status),
      ),
    ) ?? stacks[0]
  );
}

/** Contiguous bottom-up prefix that is ci_green or merged (mergeable group). */
export function mergeableStackedPrPrefix(stack: StackedPrManifest): StackedPrLayer[] {
  const ordered = [...stack.layers].sort((a, b) => a.index - b.index);
  const ready: StackedPrLayer[] = [];
  for (const layer of ordered) {
    if (layer.status === "merged") {
      ready.push(layer);
      continue;
    }
    if (layer.status === "ci_green" && layer.prUrl) {
      ready.push(layer);
      continue;
    }
    break;
  }
  return ready.filter((l) => l.status === "ci_green");
}

export function buildStackedPrMergeGuide(stack: StackedPrManifest): StackedPrMergeGuide | null {
  const prefix = mergeableStackedPrPrefix(stack);
  if (prefix.length === 0) return null;

  const waiting = stack.layers.filter(
    (l) =>
      !prefix.some((p) => p.index === l.index) &&
      l.status !== "merged" &&
      l.status !== "planned",
  );
  const planned = stack.layers.filter((l) => l.status === "planned");
  const topReady = prefix[prefix.length - 1]!;
  const { owner, repo } = (() => {
    try {
      const path = stack.repoUrl
        .replace(/^https?:\/\/github\.com\//, "")
        .replace(/\.git$/, "");
      const [o, r] = path.split("/");
      return { owner: o ?? "owner", repo: r ?? "repo" };
    } catch {
      return { owner: "owner", repo: "repo" };
    }
  })();

  const mapLines = [...stack.layers]
    .sort((a, b) => a.index - b.index)
    .map((l) => {
      const pos = stackedPrPositionLabel(stack, l.index);
      const link = l.prUrl ? labeledUrl(l.prUrl) : esc("(no PR yet)");
      const branch = l.branch ? code(l.branch) : "—";
      return bullet(`${esc(pos)} · ${esc(l.status)} · ${branch}\n  ${link}`);
    });

  const independentNote =
    prefix.length === 1 && planned.length + waiting.length > 0
      ? "Only the bottom layer is ready — merge it alone into trunk; upper layers stay stacked on top after rebase."
      : prefix.length > 1
        ? `Layers ${prefix.map((l) => l.index).join("–")} are a mergeable bottom-up group. Merging the top of that group lands everything below it.`
        : "This prefix can land into trunk now.";

  const stackNum = stack.githubStackedPrNumber;
  const tip = prNumber(topReady.prUrl);

  const uiSteps = [
    bold("GitHub UI (native stack)"),
    esc(
      `Open the ready tip PR (#${tip} — layer ${topReady.index})${stackNum ? ` on GitHub stack #${stackNum}` : ""}.`,
    ),
    esc(
      "Use Merge stack on that PR so the ready bottom-up group lands together. Never merge an upper layer before the ones under it, and do not merge these as lone PRs outside the stack.",
    ),
  ];

  const cliSteps = [
    bold("CLI (GitHub stack)"),
    code(`gh pr view ${tip} --repo ${owner}/${repo}`),
    code(`gh stack merge ${tip} --repo ${owner}/${repo}`),
    esc(
      "Stacked delivery always uses GitHub native stacks — merge from the ready tip with gh stack merge (or Merge stack in the UI).",
    ),
  ];

  const body = blocks(
    bold(`${stack.ticketId} · merge guide`),
    esc(independentNote),
    stackNum
      ? esc(`GitHub stack #${stackNum}`)
      : esc(
          "GitHub stack not registered yet (need 2+ linked PRs). Do not merge as lone PRs — wait until the stack map exists, then merge via the stack.",
        ),
    bold("Stack map"),
    mapLines.join("\n"),
    waiting.length || planned.length
      ? blocks(
          bold("Still waiting"),
          [
            ...waiting.map(
              (l) =>
                bullet(
                  `${esc(stackedPrPositionLabel(stack, l.index))} — ${esc(l.status)}`,
                ),
            ),
            ...planned.map(
              (l) =>
                bullet(
                  `${esc(stackedPrPositionLabel(stack, l.index))} — not started yet`,
                ),
            ),
          ].join("\n"),
        )
      : esc("No upper layers waiting — this is the full stack tip."),
    ...uiSteps,
    ...cliSteps,
    esc("I will not merge for you. After you merge, Ticket Intake will mark layers merged and continue."),
  );

  return {
    title: `Merge guide · ${stack.ticketId}`,
    body,
    bodyIsHtml: true,
    readyPrefix: prefix.map((l) => l.index),
    waiting: [...waiting, ...planned].map((l) => l.index),
  };
}

function prNumber(prUrl?: string): number | string {
  const m = prUrl?.match(/\/pull\/(\d+)/);
  return m?.[1] ?? "?";
}

export async function maybeNotifyStackedPrMergeGuide(input: {
  ticketId: string;
  notifier: NotifierPort;
}): Promise<{ sent: boolean; detail: string }> {
  const stack = await loadStackedPrManifest(input.ticketId);
  if (!stack) return { sent: false, detail: "no-stack" };
  const guide = buildStackedPrMergeGuide(stack);
  if (!guide) return { sent: false, detail: "nothing-ready" };

  // Only nag when there is something mergeable and either tip of built stack
  // or a clean prefix while more work continues.
  await input.notifier.notify({
    title: guide.title,
    body: guide.body,
    bodyIsHtml: true,
    ...(stack.ticketId ? { ticketId: stack.ticketId } : {}),
  });
  return {
    sent: true,
    detail: `ready:${guide.readyPrefix.join(",")}`,
  };
}
