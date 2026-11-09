import { describe, expect, it } from "vitest";
import { OPERATOR_HTML } from "../src/operatorUi.ts";
import { RADAR_CRON, runRadarRead } from "../src/radarWorker.ts";
import { collectRadar, parseArxiv, parseGithub, parseHn } from "../src/radarFetch.ts";
import { pickRadar, verifyTrend, type RadarRaw } from "../src/radar.ts";
import { loadRadar } from "../src/radarState.ts";
import { withIsolatedData } from "./helpers.ts";

function raw(partial: Partial<RadarRaw> & Pick<RadarRaw, "title">): RadarRaw {
  return {
    source: "hn",
    url: "https://example.com/item",
    summary: "",
    ...partial,
  };
}

function essay(lead: string): string {
  let text = lead.replace(/\s+/g, " ").trim();
  const extra = " The rest of the piece stays with software engineers shipping a repository.";
  while (text.length < 240) text += extra;
  return text;
}

function read(title: string, lead: string, url = "https://example.com/item"): RadarRaw {
  const body = essay(lead);
  return raw({ title, url, summary: body, body, readAs: "summary" });
}

describe("radar", () => {
  it("lists software-engineering reads and drops other agent fields", () => {
    const buried = `${essay("This weekly links post is about CSS frameworks and color palettes for marketing sites.")}${" padding".repeat(80)} One link mentions a coding agent.`;
    const headlines = pickRadar({
      raw: [
        read(
          "A coding agent for pull requests",
          "A coding agent opens a pull request against the repository and waits for review.",
          "https://example.com/pr",
        ),
        read(
          "B cloud agent reviews the repository",
          "A cloud agent reviews the repository and leaves notes on the pull request.",
          "https://example.com/cloud",
        ),
        read(
          "C agent harness for the frontend",
          "An agent harness helps a frontend engineer change the repository.",
          "https://example.com/harness",
        ),
        read(
          "D another coding agent benchmark",
          "Another coding agent benchmark measures how the agent edits a repository.",
          "https://example.com/bench",
        ),
        read(
          "MCP server for a code editor",
          "An MCP server lets a coding agent use the tools a software engineer already has in the repository.",
          "https://example.com/mcp",
        ),
        read(
          "A Controlled Study of Models, Skills, Feedback, and Curriculum in Agentic Robotics",
          "Agentic robotics asks a coding agent to implement robot policies and edit a repository.",
          "https://example.com/robot",
        ),
        read(
          "Frontier3DBench: Benchmarking Coding Agents for 3D Creation across Objects, Scenes, and Interactive Open Worlds",
          "A coding agent writes programs for 3D creation of objects and open worlds in a repository.",
          "https://example.com/3d",
        ),
        raw({
          title: "Why Lightdash",
          url: "https://example.com/bi",
          summary: `${essay("Open-source agentic BI for data teams. Ship dashboards through Git, CI, and MCP.")}${" padding".repeat(120)} A coding agent is mentioned. A coding agent is mentioned again.`,
          body: `${essay("Open-source agentic BI for data teams. Ship dashboards through Git, CI, and MCP.")}${" padding".repeat(120)} A coding agent is mentioned. A coding agent is mentioned again.`,
          readAs: "summary",
        }),
        read(
          "Video-Coder: Reinforcing Agentic Coding for Video Generation",
          "A coding agent writes programs for video generation and stores them in a repository.",
          "https://example.com/video",
        ),
        raw({ title: "Coding agent evals", url: "https://example.com/evals" }),
        raw({ title: "Weekly links", url: "https://example.com/weekly", summary: buried, body: buried, readAs: "summary" }),
        raw({ title: "Coding agent without a link", url: "javascript:alert(1)", summary: essay("A coding agent edits a repository."), body: essay("A coding agent edits a repository.") }),
      ],
    });
    expect(headlines).toHaveLength(4);
    expect(headlines.slice(0, 3).every((item) => !item.wildcard)).toBe(true);
    expect(headlines[3]?.wildcard).toBe(true);
    expect(headlines[3]?.title).toBe("MCP server for a code editor");
    expect(headlines.map((item) => item.title)).not.toContain("Weekly links");
    expect(headlines.map((item) => item.title).join(" ")).not.toMatch(/Robotics|Frontier3D|Video-Coder|Lightdash/);
    expect(headlines.every((item) => item.why.startsWith("Verified from the "))).toBe(true);
  });

  it("uses the article heading instead of an owner/repo slug", () => {
    const body = `# A coding agent for pull requests\n\n${essay("**A coding agent** opens a pull request against the repository and waits for review. https://example.com/noise")}`;
    const headlines = pickRadar({
      raw: [
        raw({
          title: "acme/vibecode",
          url: "https://github.com/acme/vibecode",
          summary: body,
          body,
          readAs: "article",
        }),
      ],
    });
    expect(headlines[0]?.title).toBe("A coding agent for pull requests");
    expect(headlines[0]?.summary.startsWith("#")).toBe(false);
    expect(headlines[0]?.summary).not.toContain("**");
    expect(headlines[0]?.summary).not.toContain("https://");
  });

  it("pairs a product name with its tagline instead of a repo slug", () => {
    const markdown = `# CodeInOven\n\n**Turn your agent into an engineer.**\n\n${essay("A coding agent opens a pull request against the repository.")}`;
    const page = `<h1 align="center">Programa</h1><p align="center">The open source terminal for running many coding agents at once.</p>${essay("A coding agent edits a repository and opens a pull request.")}`;
    const headlines = pickRadar({
      raw: [
        raw({
          title: "acme/codeinoven",
          url: "https://github.com/acme/codeinoven",
          summary: markdown,
          body: markdown,
          readAs: "article",
        }),
        raw({
          title: "acme/programa",
          url: "https://github.com/acme/programa",
          summary: page,
          body: page,
          readAs: "article",
        }),
        raw({
          title: "acme/claudin",
          url: "https://github.com/acme/claudin",
          summary: `<h1 align="center"><img src="https://example.com/icon.png" alt="" /> Claudin</h1><p>Node.js</p><p>${essay("One coding agent CLI for any model, with bash, file tools, and a repository.")}</p>`,
          body: `<h1 align="center"><img src="https://example.com/icon.png" alt="" /> Claudin</h1><p>Node.js</p><p>${essay("One coding agent CLI for any model, with bash, file tools, and a repository.")}</p>`,
          readAs: "article",
        }),
      ],
    });
    expect(headlines.map((item) => item.title)).toEqual([
      "CodeInOven: Turn your agent into an engineer",
      "Programa: The open source terminal for running many coding agents at once",
      "Claudin: One coding agent CLI for any model, with bash, file tools, and a repository",
    ]);
  });

  it("uses the readme sentence when the heading is only the repo name", () => {
    const body = `# cruise\n\n${essay("A CLI tool that orchestrates coding agent workflows and opens a pull request against the repository.")}`;
    const headlines = pickRadar({
      raw: [
        raw({
          title: "acme/cruise",
          url: "https://github.com/acme/cruise",
          summary: body,
          body,
          readAs: "article",
        }),
      ],
    });
    expect(headlines[0]?.title.startsWith("A CLI tool that orchestrates coding agent workflows")).toBe(true);
  });

  it("does not invent a wildcard when fewer than four pieces verify", () => {
    const headlines = pickRadar({
      raw: [
        read(
          "Coding agent evals",
          "A coding agent evals how software engineers review a pull request in the repository.",
          "https://example.com/evals",
        ),
        raw({
          title: "OpenAI ships a new image model",
          url: "https://example.com/image",
          summary: essay("OpenAI ships a new image model for pictures and color."),
          body: essay("OpenAI ships a new image model for pictures and color."),
          readAs: "summary",
        }),
      ],
    });
    expect(headlines.map((item) => item.title)).toEqual(["Coding agent evals"]);
    expect(headlines[0]?.wildcard).toBeUndefined();
  });

  it("parses feeds and lists only a verified title", async () => {
    expect(parseHn('{"hits":[{"title":"Coding agent","url":"https://example.com/c"}]}')[0]?.title).toBe("Coding agent");
    expect(parseHn("not-json")).toEqual([]);
    expect(parseArxiv("<entry><title>Coding agent</title><id>https://arxiv.org/abs/1</id><summary>evals</summary></entry>")[0]?.title).toBe(
      "Coding agent",
    );
    expect(parseGithub('{"items":[]}')).toEqual([]);

    const failed = await collectRadar({
      fetchImpl: async () => {
        throw new Error("offline");
      },
    });
    expect(failed).toEqual({ headlines: [], sourcesOk: 0 });

    const about = essay("A coding agent opens a pull request against the repository and waits for review.");
    const read = await collectRadar({
      fetchImpl: async (url) => {
        const href = String(url);
        if (href.includes("api.github.com/search")) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  full_name: "acme/coding-agent",
                  html_url: "https://github.com/acme/coding-agent",
                  description: "notes",
                },
                {
                  full_name: "A coding agent for pull requests",
                  html_url: "https://github.com/acme/agent",
                  description: about,
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (href.includes("/readme")) return new Response("short", { status: 200 });
        return new Response("nope", { status: 503 });
      },
    });
    expect(read.sourcesOk).toBe(1);
    expect(read.headlines.map((item) => item.title)).toEqual(["A coding agent for pull requests"]);
  });

  it("reads on Friday morning and keeps last week's list when every feed fails", async () => {
    expect(RADAR_CRON).toBe("0 7 * * 5");
    const kept = verifyTrend(
      read(
        "Coding agent evals",
        "A coding agent evals how software engineers review a pull request in the repository.",
        "https://example.com/evals",
      ),
    );
    expect(kept).toBeDefined();
    await withIsolatedData(async () => {
      const saved = await runRadarRead(async () => ({ headlines: [kept!], sourcesOk: 1 }));
      expect(saved.kept).toBe(false);
      expect((await loadRadar()).map((item) => item.title)).toEqual(["Coding agent evals"]);
      const held = await runRadarRead(async () => ({ headlines: [], sourcesOk: 0 }));
      expect(held).toMatchObject({ listed: 0, sourcesOk: 0, kept: true });
      expect((await loadRadar()).map((item) => item.title)).toEqual(["Coding agent evals"]);
    });
  });

  it("offers Fetch now on the Trends tab and the page script parses", () => {
    expect(OPERATOR_HTML).toContain('id="btnTrendFetch"');
    expect(OPERATOR_HTML).toContain("/api/operator/radar/read");
    const script = OPERATOR_HTML.slice(
      OPERATOR_HTML.lastIndexOf("<script>") + "<script>".length,
      OPERATOR_HTML.lastIndexOf("</script>"),
    );
    expect(() => new Function(script)).not.toThrow();
  });
});
