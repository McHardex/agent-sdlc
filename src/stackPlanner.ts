/**
 * Stack layer planner — Manager Ask (Cursor) only. No Gemini, no heuristic.
 */
import { z } from "zod";
import { managerAskObject } from "./managerAsk.ts";
import { log } from "./log.ts";
import type { StackLayer } from "./stack.ts";

const PlanSchema = z.object({
  layers: z
    .array(
      z.object({
        title: z.string(),
        scope: z.string(),
        acceptance: z.string(),
        dependsOn: z.string().optional(),
      }),
    )
    .min(1)
    .max(8),
});

const SYSTEM = [
  "You plan a stacked PR delivery for a coding manager.",
  "Each layer must be an atomic, self-contained unit a human can review alone.",
  "Each layer must be able to compile and keep existing CI green on its own (no half-baked breaks).",
  "Order by dependency: contracts/schema → core behavior → adapters/UI → cleanup.",
  "Keep related items together (e.g. DB column + ORM + validation in one layer).",
  "Prefer fewer layers; only split when a single PR would hurt review or CI.",
  "Do not split by line count or arbitrary file groups.",
  "Return JSON: { \"layers\": [ { \"title\", \"scope\", \"acceptance\", \"dependsOn?\" } ] }",
].join("\n");

export type PlannedLayer = {
  title: string;
  scope: string;
  acceptance: string;
  dependsOn?: string;
};

export type StackPlannerPort = {
  plan: (input: {
    text: string;
    ticketId: string;
    apiKey?: string;
  }) => Promise<PlannedLayer[]>;
};

export async function planStackLayers(input: {
  text: string;
  ticketId: string;
  apiKey?: string;
}): Promise<PlannedLayer[]> {
  // Tests inject via scripted planner — production never invents layers offline.
  if (process.env.AGENT_SDLC_STACK_PLANNER === "scripted") {
    const raw = process.env.AGENT_SDLC_STACK_PLAN_JSON?.trim();
    if (!raw) {
      throw new Error("scripted stack planner missing AGENT_SDLC_STACK_PLAN_JSON");
    }
    const parsed = PlanSchema.parse(JSON.parse(raw));
    return parsed.layers.map((l) => ({
      title: l.title.trim(),
      scope: l.scope.trim(),
      acceptance: l.acceptance.trim(),
      ...(l.dependsOn?.trim() ? { dependsOn: l.dependsOn.trim() } : {}),
    }));
  }

  const object = await managerAskObject({
    system: SYSTEM,
    schema: PlanSchema,
    user: [
      `Ticket: ${input.ticketId}`,
      "",
      "Ticket brief:",
      input.text.trim(),
    ].join("\n"),
    ...(input.apiKey ? { apiKey: input.apiKey } : {}),
  });

  const layers = object.layers
    .map((l) => ({
      title: l.title.trim(),
      scope: l.scope.trim(),
      acceptance: l.acceptance.trim(),
      ...(l.dependsOn?.trim() ? { dependsOn: l.dependsOn.trim() } : {}),
    }))
    .filter((l) => l.title && l.scope);

  if (layers.length === 0) {
    throw new Error("stack planner returned no usable layers");
  }

  log.info("stack", "Planned stacked layers", {
    ticket: input.ticketId,
    layers: layers.length,
  });
  return layers;
}

export function createStackPlanner(): StackPlannerPort {
  return { plan: planStackLayers };
}

export function plannedToStackLayers(planned: PlannedLayer[]): StackLayer[] {
  const at = new Date().toISOString();
  return planned.map((p, i) => ({
    index: i + 1,
    title: p.title,
    scope: p.scope,
    acceptance: p.acceptance,
    status: "planned" as const,
    ...(p.dependsOn
      ? { dependsOn: p.dependsOn }
      : i > 0
        ? { dependsOn: `layer ${i}` }
        : {}),
    updatedAt: at,
  }));
}
