/**
 * Notifier manager — plan tool steps, run them, then tell the human what happened.
 * Free-form Telegram turns use this instead of keyword routes.
 */
import { z } from "zod";
import { waiveDailyBudget, getSpendBreakdown, isDailyBudgetWaived } from "./budget.ts";
import { addProposal } from "./proposals.ts";
import {
  isPostPrAutomatedCapExceeded,
  isPostPrOverride,
  isPrCleanup,
  overrideIncludesWork,
  PR_CLEANUP_INSTRUCTION,
  postPrLimitWaivedUntil,
  waivePostPrLimit,
} from "./postPrAutomatedCap.ts";
import { recallJournal } from "./journalRecall.ts";
import { log } from "./log.ts";
import { managerLlmObject, managerLlmChat } from "./managerLlm.ts";
import { buildChatReplyNotify } from "./operatorNotify.ts";
import type {
  CloudAgentCoderPort,
  JobRecord,
  MemoryPort,
  NotifierPort,
} from "./ports.ts";
import { latestByTicketId } from "./jobState.ts";
import { getActive, setRunState, type RunState } from "./workspace.ts";
import { continueBriefPr } from "./processHumanReply/deskMutate.ts";
import {
  deskClosePr,
  deskCommentPr,
  deskOrientTicket,
  deskPickupTicket,
  deskPrioritizeTicket,
  deskRunIntake,
  deskSyncPr,
  deskUnarchiveTicket,
  type DeskSend,
} from "./processHumanReply/deskActions.ts";
import {
  formatSpendFactsPlain,
  prUrlOnTicket,
} from "./processHumanReply/shared.ts";
import { formatLocalJobMemory } from "./notifierChatHeuristics.ts";

const TOOLS = [
  "set_run_state",
  "waive_daily_budget",
  "run_intake",
  "pickup_ticket",
  "prioritize_ticket",
  "sync_pr",
  "close_pr",
  "comment_pr",
  "orient_ticket",
  "unarchive_ticket",
  "steer_coder",
  "file_improvement",
  "waive_post_pr_limit",
  "recall_journal",
] as const;

const StepSchema = z.object({
  tool: z.enum(TOOLS),
  ticketId: z.string().optional(),
  runState: z.enum(["running", "paused", "stopped"]).optional(),
  comment: z.string().optional(),
  instruction: z.string().optional(),
  journalQuery: z.string().optional(),
});

const PlanSchema = z.object({
  understanding: z.string(),
  /** True only when they are answering an open Grill/Decision/Orient/Wayfinder. */
  answerNeedsYou: z.boolean().default(false),
  ticketId: z.string().optional(),
  /** Empty when this turn is only a question. Max 4. */
  steps: z.array(StepSchema).max(4).default([]),
  /** Used only when steps is empty. Do not promise an action you did not put in steps. */
  reply: z.string().default(""),
});

export type ManagerPlan = z.infer<typeof PlanSchema>;

const PLAN_SYSTEM = [
  "You are the Software Factory manager on Telegram — the operator's admin interface.",
  "You cannot edit source code. You can run factory admin tools, then the human hears what those tools actually did.",
  "Pick tools for anything that changes factory state. Questions with no state change use steps: [] and a reply grounded in the context.",
  "waive_daily_budget only when they name the daily spend cap, the budget, or a dollar amount.",
  "waive_post_pr_limit when they want the post-PR follow-up limit lifted, in any wording (override, lift the limit, ignore the cap, keep going). That is not the daily spend cap.",
  "If they want the open pull request cleaned so it only contains the ticket, waive_post_pr_limit and steer_coder. The instruction must say to remove edits that are not the ticket, add nothing new, and not open a second PR.",
  "steer_coder only for work on the open ticket or its pull request: review comments on that PR, the ticket's own bug, or cleaning that PR. Put their words in instruction.",
  "file_improvement when the note is a different fix, a new idea, or anything that is not this ticket. Do not steer_coder that onto the open pull request.",
  "If they say a ticket is merged or paste a PR URL, use sync_pr (the tool looks up open and merged PRs).",
  "If they want the next labeled ticket, use run_intake or pickup_ticket on the ticket that is not already pr_closed.",
  "If one ticket is already needs_you and they are answering that ticket, use steer_coder with their words as instruction. Do not pickup_ticket that ticket — a new run is ignored while it is waiting.",
  "answerNeedsYou=true only for a bare yes, retry, or numbered yes to an open Grill/Decision/Orient/Wayfinder. A sentence about that same ticket is steer_coder. A different idea is file_improvement.",
  "Never claim you started, waived, or linked something unless that tool is in steps.",
  "AGENTS.md is already loaded as your project rule. Follow its Graph. Do not invent pieces.",
  "Return JSON only.",
].join("\n");

function snapshot(jobs: JobRecord[]): string {
  const rows = [...latestByTicketId(jobs).values()]
    .filter((j) => j.ticketId)
    .slice(-12)
    .map(
      (j) =>
        `${j.ticketId} ${j.status} ${(j.summary || j.detail || "").replace(/\s+/g, " ").slice(0, 100)}`,
    );
  return rows.join("\n") || "(no jobs)";
}

function stripHtml(html: string): string {
  return html
    .replace(/<a href="([^"]+)"[^>]*>[\s\S]*?<\/a>/gi, "$1")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type ManagerLoopInput = {
  text: string;
  jobs: JobRecord[];
  memory: MemoryPort;
  notifier: NotifierPort;
  source: string;
  coder?: CloudAgentCoderPort;
  modelId?: string;
  send?: DeskSend;
  openNeedsYou?: string;
};

export type ManagerLoopResult =
  | { kind: "done"; result: { status: string; detail?: string } }
  | { kind: "answer_needs_you"; ticketId?: string };

async function planTurn(input: ManagerLoopInput, journal: string): Promise<ManagerPlan> {
  const active = await getActive().catch(() => null);
  const spend = await getSpendBreakdown().catch(() => null);
  const waived = await isDailyBudgetWaived().catch(() => false);
  const object = await managerLlmObject({
    system: PLAN_SYSTEM,
    schema: PlanSchema,
    user: [
      `Human: ${input.text.trim()}`,
      "",
      `Factory runState: ${active?.runState ?? "unknown"}`,
      `Daily cap waived: ${waived ? "yes" : "no"}`,
      "",
      "Local memory (jobs + open decisions):",
      formatLocalJobMemory(
        input.jobs,
        [...latestByTicketId(input.jobs).values()]
          .filter((j) => j.status === "needs_you" && j.ticketId)
          .map((j) => ({
            ticketId: j.ticketId!,
            detail: j.detail,
          })),
      ),
      "",
      "Open needs_you:",
      input.openNeedsYou?.trim() || "(none)",
      "",
      "Spend:",
      spend ? formatSpendFactsPlain(spend) : "(unavailable)",
      "",
      "Journal hits:",
      journal,
    ].join("\n"),
  });
  return {
    ...object,
    steps: object.steps.slice(0, 4),
    reply: object.reply?.trim() || "",
  };
}

/**
 * Pickup re-queues the ticket. A needs_you that already has a coder ignores
 * that queue. The human's words belong on the existing agent.
 * Setup-blocked waits still retry through pickup.
 */
export function steerInsteadOfPickup(job: JobRecord | undefined): boolean {
  if (!job || job.status !== "needs_you") return false;
  if (/^##\s*Setup blocked\b/im.test(job.detail || "")) return false;
  return Boolean(job.agentId || job.branch);
}

function planTicketWithPr(jobs: JobRecord[]): string | undefined {
  return [...latestByTicketId(jobs).values()].find(
    (job) =>
      job.ticketId &&
      (job.status === "pr_opened" ||
        job.status === "pr_paused" ||
        job.status === "needs_you"),
  )?.ticketId;
}

/** Run planned admin tools. Notifier captures text; caller sends one message. */
export async function executeManagerSteps(input: {
  text: string;
  plan: ManagerPlan;
  jobs: JobRecord[];
  memory: MemoryPort;
  notifier: NotifierPort;
  source: string;
  coder?: CloudAgentCoderPort;
  modelId?: string;
  send?: DeskSend;
}): Promise<string[]> {
  const notes: string[] = [];
  const candidates = [...latestByTicketId(input.jobs).keys()];
  const steered = new Set<string>();
  for (const step of input.plan.steps) {
    const ticketId = step.ticketId || input.plan.ticketId;
    try {
      if (step.tool === "set_run_state") {
        const state = (step.runState ?? "running") as RunState;
        await setRunState(state);
        notes.push(`Factory is ${state}.`);
        continue;
      }
      if (step.tool === "waive_daily_budget") {
        const until = await waiveDailyBudget();
        await setRunState("running");
        notes.push(`Daily spend cap waived until ${until}. Factory is running.`);
        continue;
      }
      if (step.tool === "recall_journal") {
        notes.push(
          await recallJournal({
            query: step.journalQuery?.trim() || input.text,
            limit: 8,
          }),
        );
        continue;
      }
      if (step.tool === "file_improvement") {
        const title = (step.instruction || input.text).replace(/\s+/g, " ").trim().slice(0, 140);
        const proposal = await addProposal({
          id: `desk-${Date.now()}`,
          title: title || "Improvement from Telegram",
          evidence: `From the manager on Telegram: ${input.text.trim()}`,
        });
        notes.push(
          `Filed on Improvements: ${proposal.title}. It is not on the open pull request.`,
        );
        continue;
      }
      if (step.tool === "waive_post_pr_limit") {
        const id = ticketId || planTicketWithPr(input.jobs);
        const prUrl = prUrlOnTicket(input.jobs, id);
        if (!prUrl) {
          notes.push("No open pull request to lift the post-PR limit on.");
          continue;
        }
        const until = await waivePostPrLimit(input.memory, prUrl);
        notes.push(
          `Post-PR limit lifted until ${until}. Fixes you ask for on this pull request can run. Other ideas still go to Improvements.`,
        );
        continue;
      }
      if (step.tool === "run_intake") {
        await deskRunIntake({
          text: input.text,
          memory: input.memory,
          notifier: input.notifier,
          ...(input.send ? { send: input.send } : {}),
        });
        continue;
      }
      if (!ticketId) {
        notes.push(`${step.tool} needs a ticket id.`);
        continue;
      }
      const desk = {
        text: input.text,
        ...(ticketId ? { ticketId } : {}),
        candidates,
        briefTicketIds: candidates,
        jobs: input.jobs,
        memory: input.memory,
        notifier: input.notifier,
        ...(input.send ? { send: input.send } : {}),
      };
      if (
        (step.tool === "pickup_ticket" || step.tool === "steer_coder") &&
        ticketId
      ) {
        const latest = latestByTicketId(input.jobs).get(ticketId);
        const steer =
          step.tool === "steer_coder" || steerInsteadOfPickup(latest);
        if (steer) {
          if (steered.has(ticketId)) continue;
          steered.add(ticketId);
          const continued = await continueBriefPr({
            text: input.text,
            note: step.instruction || input.text,
            ticketId,
            jobs: input.jobs,
            memory: input.memory,
            notifier: input.notifier,
            source: input.source,
            ...(input.coder ? { coder: input.coder } : {}),
            ...(input.modelId ? { modelId: input.modelId } : {}),
          });
          if (continued.chat) notes.push(continued.chat);
        } else {
          await deskPickupTicket(desk);
        }
      } else if (step.tool === "prioritize_ticket" && ticketId) {
        await deskPrioritizeTicket(desk);
      } else if (step.tool === "sync_pr" && ticketId) {
        await deskSyncPr(desk);
      } else if (step.tool === "close_pr" && ticketId) {
        await deskClosePr(desk);
      } else if (step.tool === "comment_pr" && ticketId) {
        await deskCommentPr({
          ...desk,
          ...(step.comment ? { prComment: step.comment } : {}),
        });
      } else if (step.tool === "orient_ticket" && ticketId) {
        await deskOrientTicket(desk);
      } else if (step.tool === "unarchive_ticket" && ticketId) {
        await deskUnarchiveTicket({
          text: input.text,
          ...(ticketId ? { ticketId } : {}),
          candidates,
          briefTicketIds: candidates,
          memory: input.memory,
          notifier: input.notifier,
        });
      }
    } catch (error) {
      notes.push(
        `${step.tool} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return notes;
}

export async function runManagerLoop(
  input: ManagerLoopInput,
): Promise<ManagerLoopResult> {
  const journal = await recallJournal({ query: input.text }).catch(
    () => "(journal unavailable)",
  );
  let plan: ManagerPlan;
  try {
    plan = await planTurn(input, journal);
  } catch (error) {
    log.warn("manager-desk", "Plan failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    const ping = buildChatReplyNotify({
      title: "Couldn't process",
      reply: "I couldn't plan that turn. Say it again in one short line.",
    });
    await input.notifier.notify({
      title: ping.title,
      body: ping.body,
      bodyIsHtml: true,
    });
    return { kind: "done", result: { status: "manager_plan_failed" } };
  }

  if (isPrCleanup(input.text) || isPostPrOverride(input.text)) {
    const ticketId =
      plan.ticketId ||
      plan.steps.find((s) => s.ticketId)?.ticketId ||
      planTicketWithPr(input.jobs);
    const steer = plan.steps.find((s) => s.tool === "steer_coder");
    const steps: ManagerPlan["steps"] = [
      {
        tool: "waive_post_pr_limit",
        ...(ticketId ? { ticketId } : {}),
      },
    ];
    if (
      isPrCleanup(input.text) ||
      overrideIncludesWork(input.text) ||
      overrideIncludesWork(steer?.instruction || "")
    ) {
      steps.push({
        tool: "steer_coder",
        ...(ticketId ? { ticketId } : {}),
        instruction: isPrCleanup(input.text)
          ? `${PR_CLEANUP_INSTRUCTION}\n${input.text.trim()}`
          : steer?.instruction || input.text,
      });
    }
    plan = {
      ...plan,
      answerNeedsYou: false,
      ...(ticketId ? { ticketId } : {}),
      steps,
    };
  }

  log.info("manager-desk", "Planned", {
    tools: plan.steps.map((s) => s.tool).join(",") || "(talk)",
    answerNeedsYou: plan.answerNeedsYou,
    ticket: plan.ticketId ?? null,
  });

  const ticketForAck =
    plan.ticketId || plan.steps.find((s) => s.ticketId)?.ticketId;
  const latest = latestByTicketId(input.jobs);
  const willSteer = plan.steps.some((step) => {
    if (step.tool === "steer_coder") return true;
    if (step.tool !== "pickup_ticket") return false;
    const id = step.ticketId || plan.ticketId;
    if (!id) return false;
    return steerInsteadOfPickup(latest.get(id));
  });
  const steerTicket = ticketForAck;
  const steerPr = prUrlOnTicket(input.jobs, steerTicket);
  const limitLifted = Boolean(
    steerPr && postPrLimitWaivedUntil(input.jobs, steerPr),
  );
  const capBlocksSteer =
    willSteer &&
    !isPostPrOverride(input.text) &&
    !isPrCleanup(input.text) &&
    !limitLifted &&
    Boolean(steerPr && isPostPrAutomatedCapExceeded(input.jobs, steerPr));
  if (willSteer && !capBlocksSteer) {
    await input.notifier.notify({
      title: ticketForAck ? `On it · ${ticketForAck}` : "On it",
      body: "Sending that to the coder now. I'll message you when it finishes.",
    });
  }

  if (plan.answerNeedsYou && plan.steps.length === 0) {
    return {
      kind: "answer_needs_you",
      ...(plan.ticketId ? { ticketId: plan.ticketId } : {}),
    };
  }

  const captured: string[] = [];
  const quiet: NotifierPort = {
    notify: async (n) => {
      const plain = stripHtml(n.body || "");
      if (plain) captured.push(plain);
    },
  };
  const extra = await executeManagerSteps({
    ...input,
    plan,
    notifier: quiet,
  });
  const lines = [...captured, ...extra].filter(Boolean);
  const steerReply = extra.filter(Boolean).join("\n\n");

  let reply = "";
  if (willSteer && steerReply) {
    reply = steerReply;
  } else if (lines.length === 0) {
    reply =
      plan.reply ||
      (await managerLlmChat({
        system:
          "Answer the operator in 2–4 sentences using only the facts below. Do not invent tickets, dollars, or PR links.",
        user: [`Human: ${input.text}`, "", "Journal:", journal, "", "Jobs:", snapshot(input.jobs)].join(
          "\n",
        ),
      }).catch(() => journal.slice(0, 500)));
  } else {
    reply = lines.join("\n\n").slice(0, 3500);
  }

  const ticketId = plan.ticketId || plan.steps.find((s) => s.ticketId)?.ticketId;
  const done = willSteer && reply.startsWith("Done.");
  const ping = buildChatReplyNotify({
    title: ticketId ? `${done ? "Done" : "Re"} · ${ticketId}` : "Factory",
    reply,
    ...(ticketId && !willSteer ? { ticketId } : {}),
  });
  await input.notifier.notify({
    title: ping.title,
    body: ping.body,
    bodyIsHtml: true,
    ...(ticketId ? { ticketId } : {}),
  });
  return {
    kind: "done",
    result: {
      status: lines.length ? "manager_acted" : "manager_reply",
      detail: ticketId ?? plan.understanding.slice(0, 80),
    },
  };
}
