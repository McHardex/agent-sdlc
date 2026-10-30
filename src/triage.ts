import { inngest } from "./client.ts";
import { appGraph } from "./agent.ts";

export const triageEvent = inngest.createFunction(
  {
    id: "jev-triage-router",
    retries: 3,
    triggers: [{ event: "system/event.received" }],
  },
  async ({ event, step }) => {

    // 1. Classification (Jev)
    const classification = await step.run("jev-classify-intent", async () => {
      const text = event.data.message.toLowerCase();
      if (text.includes("outage")) return "P0_CRITICAL";
      if (text.includes("bug") || text.includes("fix")) return "FRONTEND_TASK";
      return "BACKLOG";
    });

    // 2. LangGraph Execution
    await step.run("execute-langgraph", async () => {
      if (classification === "FRONTEND_TASK" || classification === "BACKLOG") {
        console.log("\n🌀 Starting LangGraph SDLC Orchestration...");

        // REPLACE THESE STRINGS WITH YOUR REAL REPO URL AND BUG DESCRIPTION
        await appGraph.invoke({
          repoUrl: "https://github.com/McHardex/sinmisola.git",
          ticketDescription: event.data.message, // Passes the event message as the bug description
          status: "pending",
          logs: ""
        });

        console.log("\n🎉 LangGraph Workflow Complete!");
      }
    });

    return { success: true, classification };
  }
);