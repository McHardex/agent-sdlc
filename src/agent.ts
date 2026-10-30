import { StateGraph, START, END, Annotation } from "@langchain/langgraph";
import { generateText, tool, stepCountIs } from "ai";
import { google } from "@ai-sdk/google";
import { Sandbox } from "@e2b/code-interpreter";
import { z } from "zod";

// 1. Define the Macro-State (The shared memory)
export const GraphState = Annotation.Root({
  ticketDescription: Annotation<string>(),
  repoUrl: Annotation<string>(),
  status: Annotation<"pending" | "pr_ready" | "failed">(),
  logs: Annotation<string>(),
});

// 2. The Micro-Loop Node (The Autonomous Tool-Calling Agent)
const autonomousCoderNode = async (state: typeof GraphState.State) => {
  console.log("👷 [LangGraph] Routing task to Autonomous Coder...");
  console.log("☁️ [Coder] Booting secure E2B Sandbox...");

  const sandbox = await Sandbox.create();
  const repoDir = "/home/user/repo";

  try {
    // 1. Authenticate and clone ONCE
    const githubToken = process.env.GITHUB_TOKEN;
    if (!githubToken) throw new Error("GITHUB_TOKEN is missing in .env");

    const authenticatedRepoUrl = state.repoUrl.replace("https://", `https://${githubToken}@`);

    console.log(`📥 [Coder] Cloning repository securely...`);
    const cloneResult = await sandbox.commands.run(`git clone ${authenticatedRepoUrl} ${repoDir}`);

    if (cloneResult.exitCode !== 0) {
      throw new Error(`Git clone failed: ${cloneResult.stderr}`);
    }

    console.log("🧠 [Coder] Unleashing Gemini to explore and fix the bug autonomously...");

    const { text } = await generateText({
      model: google("gemini-3.8-flash"),
      stopWhen: stepCountIs(10),
      prompt: `
        You are an autonomous Senior Software Engineer.
        A repository has been cloned to ${repoDir}.
        
        Your task (Jira Ticket): ${state.ticketDescription}
        
        Instructions:
        1. Explore the repository using the terminal to understand the stack.
        2. Find the relevant files causing the bug.
        3. Apply the fix using the overwriteFile tool.
        4. Verify your fix by running the appropriate test or build commands in the terminal (e.g., npm run build, npm test).
        5. When you are completely done and verified, include the exact word "SUCCESS_FIXED" in your final response. If you cannot fix it, explain why.
      `,
      tools: {
        runTerminalCommand: tool({
          description: "Execute a shell command in the repo. When using grep, ALWAYS use --exclude-dir=.git --exclude-dir=node_modules.",
          inputSchema: z.object({
            command: z.string().describe("The bash command to execute"),
          }),
          execute: async ({ command }) => {
            console.log(`\n🤖 Agent ran: $ ${command}`);
            const result = await sandbox.commands.run(`cd ${repoDir} && ${command}`);
            let output = result.stdout || result.stderr || "Command executed with no output.";

            // SECURITY GUARDRAIL: Never send more than 3000 characters back to the LLM
            if (output.length > 3000) {
              console.log(`⚠️ Output was too large (${output.length} chars). Truncating...`);
              output = output.substring(0, 3000) + "\n\n...[OUTPUT TRUNCATED FOR LENGTH. USE 'head', 'tail', OR SPECIFIC FILE PATHS TO READ MORE]...";
            }

            return output;
          },
        }),
        overwriteFile: tool({
          description: "Overwrite a file with new code. Use this to apply your fixes.",
          inputSchema: z.object({
            filePath: z.string().describe("Relative path to the file (e.g., src/App.tsx)"),
            newContent: z.string().describe("The complete new file content"),
          }),
          execute: async ({ filePath, newContent }) => {
            console.log(`\n🤖 Agent updated file: ${filePath}`);
            await sandbox.files.write(`${repoDir}/${filePath}`, newContent);
            return `Successfully updated ${filePath}`;
          },
        }),
      },
    });

    console.log("\n📝 [Coder] Agent Final Report:\n", text);

    if (text.includes("SUCCESS_FIXED")) {
      await sandbox.commands.run(`cd ${repoDir} && git config --global user.email "bot@agent.com" && git config --global user.name "Agent Coder" && git add . && git commit -m "Fix: ${state.ticketDescription}"`);
      console.log("✅ [Coder] Fix committed to local git inside sandbox.");
      return { status: "pr_ready", logs: text };
    } else {
      console.log("❌ [Coder] Agent failed to verify the fix.");
      return { status: "failed", logs: text };
    }
  } catch (error: any) {
    console.error("❌ [Coder] Sandbox or Agent crashed:", error);
    return { status: "failed", logs: error.message };
  } finally {
    await sandbox.kill();
    console.log("🔒 [Coder] Sandbox destroyed securely.");
  }
};

// 3. Human Review Node (The exit gateway)
const notifyHumanNode = async (state: typeof GraphState.State) => {
  console.log(`\n🔔 [LangGraph] Notification to Adebisi:`);
  if (state.status === "pr_ready") {
    console.log(`💬 "Hey! I fixed the bug and the PR is ready for your review."`);
  } else {
    console.log(`💬 "I tried to fix the bug but got stuck. Here is my report:\n${state.logs}"`);
  }
  return {};
};

// 4. Compile the Graph Architecture
export const appGraph = new StateGraph(GraphState)
  .addNode("coder", autonomousCoderNode)
  .addNode("human_review", notifyHumanNode)
  .addEdge(START, "coder")
  .addEdge("coder", "human_review")
  .addEdge("human_review", END)
  .compile();