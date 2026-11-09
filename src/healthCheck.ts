/**
 * One nightly health pass. Local checks are free. Opening a canary issue
 * or a fix issue happens only when the caller allows live side effects
 * (production, or an explicit override).
 */
import { latestByTicketId } from "./jobState.ts";
import type { JobRecord } from "./ports.ts";
import {
  CANARY_BUDGET_USD,
  type HealthNight,
  type HealthState,
  nextCanaryRepo,
  stabilizationAfter,
  CANARY_STUCK_MS,
} from "./healthState.ts";
import { findStuckJobs, type StuckJob } from "./stuckSweep.ts";

export type HealthCheckRow = {
  name: string;
  ok: boolean;
  detail: string;
};

export type HealthReport = {
  ok: boolean;
  failed: string[];
  checks: HealthCheckRow[];
  stabilization: "on" | "ended";
  fixIssue?: string;
};

export type HealthIssue = {
  repo: string;
  title: string;
  body: string;
  labels: string[];
};

export type OpenedIssue = {
  url: string;
  ticketId: string;
};

export function ticketIdFromIssueUrl(url: string): string | null {
  const match = url.match(/github\.com\/([^/\s]+)\/([^/\s]+)\/issues\/(\d+)/i);
  if (!match) return null;
  return `${match[1]}/${match[2]}#${match[3]}`;
}

export function prUrlFromJob(job: JobRecord | undefined): string | undefined {
  const detail = job?.detail?.trim() ?? "";
  return /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/i.test(detail)
    ? detail
    : undefined;
}

function canaryIssue(repo: string, day: string): HealthIssue {
  return {
    repo,
    title: `Canary ${day}: add a README line`,
    body: [
      "Nightly canary. Add one line to README.md:",
      `Canary ${day}.`,
      "",
      `Use the cheapest coder model. One Cloud Agent. Stop near $${CANARY_BUDGET_USD.toFixed(2)}.`,
      "When the pull request is ready, this check closes the pull request and this issue.",
    ].join("\n"),
    labels: ["agent", "canary"],
  };
}

function fixKey(failed: string[], stuck: StuckJob[]): string {
  return failed
    .filter((name) => {
      if (name !== "stuck_jobs") return true;
      return stuck.some((job) => job.reason === "no_live_agent");
    })
    .sort()
    .join("+");
}

function remember(state: HealthState, night: HealthNight): HealthState {
  const nights = [night, ...state.nights].slice(0, 14);
  return {
    nights,
    stabilization: stabilizationAfter(nights),
    ...(state.lastCanaryRepo ? { lastCanaryRepo: state.lastCanaryRepo } : {}),
    ...(state.openCanary ? { openCanary: state.openCanary } : {}),
    ...(!night.ok && state.openFixKey ? { openFixKey: state.openFixKey } : {}),
  };
}

export async function runHealthCheck(input: {
  now?: number;
  allowLiveSideEffects: boolean;
  repliesCanArrive: boolean;
  jobs: JobRecord[];
  liveAgentIds?: string[];
  state: HealthState;
  codingRepo?: string;
  runCommand: (name: "vitest" | "stacked_smoke") => Promise<{ ok: boolean; detail: string }>;
  roundTrip: () => Promise<{ ok: boolean; detail: string }>;
  openIssue: (issue: HealthIssue) => Promise<OpenedIssue | { error: string }>;
  closeCanary: (target: { issueUrl: string; prUrl?: string }) => Promise<{ ok: boolean; detail: string }>;
}): Promise<{ report: HealthReport; state: HealthState }> {
  const now = input.now ?? Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  const checks: HealthCheckRow[] = [];
  let state: HealthState = { ...input.state, nights: [...input.state.nights] };

  for (const name of ["vitest", "stacked_smoke"] as const) {
    const result = await input.runCommand(name);
    checks.push({ name, ok: result.ok, detail: result.detail.slice(0, 300) });
  }

  const stuck = findStuckJobs({
    jobs: input.jobs,
    ...(input.liveAgentIds ? { liveAgentIds: input.liveAgentIds } : {}),
    repliesCanArrive: input.repliesCanArrive,
  });
  checks.push({
    name: "stuck_jobs",
    ok: stuck.length === 0,
    detail: stuck.length
      ? stuck.map((job) => `${job.ticketId} ${job.reason}`).join("; ").slice(0, 300)
      : "No running job without an agent, and replies can reach open questions.",
  });

  const trip = await input.roundTrip();
  checks.push({ name: "telegram", ok: trip.ok, detail: trip.detail.slice(0, 300) });

  const localOk = checks.every((check) => check.ok);
  const canary = await settleOrOpenCanary({
    now,
    day,
    localOk,
    allowLive: input.allowLiveSideEffects,
    jobs: input.jobs,
    state,
    openIssue: input.openIssue,
    closeCanary: input.closeCanary,
  });
  checks.push(canary.check);
  state = canary.state;

  const failed = checks.filter((check) => !check.ok).map((check) => check.name);
  const key = fixKey(failed, stuck);
  if (key && input.allowLiveSideEffects && !input.codingRepo) {
    checks.push({
      name: "fix_issue",
      ok: false,
      detail: "No coding repo is set, so no fix issue was opened.",
    });
    failed.push("fix_issue");
  }
  let fixIssue: string | undefined;
  if (key && input.allowLiveSideEffects && input.codingRepo) {
    if (state.openFixKey === key) {
      fixIssue = "already open";
    } else {
      const opened = await input.openIssue({
        repo: input.codingRepo,
        title: `Health check failed: ${key}`.slice(0, 240),
        body: [
          "The nightly health check failed. Add a failing test that reproduces this, then fix it.",
          "",
          ...checks.filter((check) => !check.ok).map((check) => `${check.name}: ${check.detail}`),
        ].join("\n"),
        labels: ["agent", "self-improve"],
      });
      if ("url" in opened) {
        fixIssue = opened.url;
        state = { ...state, openFixKey: key };
      } else {
        checks.push({ name: "fix_issue", ok: false, detail: opened.error });
        failed.push("fix_issue");
      }
    }
  }

  const night: HealthNight = {
    at: new Date(now).toISOString(),
    ok: failed.length === 0,
    failed,
    canary: canary.completed,
  };
  state = remember(state, night);

  return {
    report: {
      ok: night.ok,
      failed,
      checks,
      stabilization: state.stabilization,
      ...(fixIssue ? { fixIssue } : {}),
    },
    state,
  };
}

async function settleOrOpenCanary(input: {
  now: number;
  day: string;
  localOk: boolean;
  allowLive: boolean;
  jobs: JobRecord[];
  state: HealthState;
  openIssue: (issue: HealthIssue) => Promise<OpenedIssue | { error: string }>;
  closeCanary: (target: { issueUrl: string; prUrl?: string }) => Promise<{ ok: boolean; detail: string }>;
}): Promise<{ check: HealthCheckRow; state: HealthState; completed: boolean }> {
  const open = input.state.openCanary;
  if (open) {
    const job = latestByTicketId(input.jobs).get(open.ticketId);
    const prUrl = prUrlFromJob(job);
    const finished = job?.status === "pr_opened" || job?.status === "pr_closed" || !!prUrl;
    if (finished) {
      const closed = await input.closeCanary({
        issueUrl: open.issueUrl,
        ...(prUrl ? { prUrl } : {}),
      });
      if (!closed.ok) {
        return {
          check: { name: "canary", ok: false, detail: closed.detail },
          state: input.state,
          completed: false,
        };
      }
      const { openCanary: _drop, ...rest } = input.state;
      return {
        check: { name: "canary", ok: true, detail: `Closed ${open.ticketId}. ${closed.detail}` },
        state: rest,
        completed: true,
      };
    }
    const age = input.now - Date.parse(open.openedAt);
    if (age >= CANARY_STUCK_MS) {
      return {
        check: {
          name: "canary",
          ok: false,
          detail: `${open.ticketId} has no pull request after a day.`,
        },
        state: input.state,
        completed: false,
      };
    }
    return {
      check: { name: "canary", ok: true, detail: `${open.ticketId} is still in flight.` },
      state: input.state,
      completed: false,
    };
  }

  if (!input.allowLive) {
    return {
      check: {
        name: "canary",
        ok: true,
        detail: "Skipped on this machine. The canary opens in production.",
      },
      state: input.state,
      completed: false,
    };
  }
  if (!input.localOk) {
    return {
      check: {
        name: "canary",
        ok: true,
        detail: "Skipped because a local check failed. No canary spend.",
      },
      state: input.state,
      completed: false,
    };
  }

  const repo = nextCanaryRepo(input.state.lastCanaryRepo);
  const opened = await input.openIssue(canaryIssue(repo, input.day));
  if ("error" in opened) {
    return {
      check: { name: "canary", ok: false, detail: opened.error },
      state: input.state,
      completed: false,
    };
  }
  return {
    check: { name: "canary", ok: true, detail: opened.url },
    state: {
      ...input.state,
      lastCanaryRepo: repo,
      openCanary: {
        repo,
        issueUrl: opened.url,
        ticketId: opened.ticketId,
        openedAt: new Date(input.now).toISOString(),
      },
    },
    completed: true,
  };
}
