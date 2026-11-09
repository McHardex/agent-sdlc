import { describe, expect, it } from "vitest";
import {
  canonicalizeGithubTicketId,
  githubTicketId,
  isRealTrackerTicketId,
  parseGithubTicketId,
} from "../src/githubTicketId.ts";
import { issueToTicket } from "../src/githubTracker.ts";

describe("githubTicketId", () => {
  it("parses owner/repo#N", () => {
    expect(parseGithubTicketId("acme/widget#9")).toEqual({
      owner: "acme",
      repo: "widget",
      number: 9,
    });
    expect(githubTicketId("acme", "widget", 9)).toBe("acme/widget#9");
  });

  it("canonicalizes legacy GH-N with repoUrl", () => {
    expect(
      canonicalizeGithubTicketId(
        "GH-9",
        "https://github.com/acme/widget.git",
      ),
    ).toBe("acme/widget#9");
    expect(canonicalizeGithubTicketId("GH-9")).toBe("GH-9");
  });

  it("isRealTrackerTicketId accepts canonical, legacy, and Jira", () => {
    expect(isRealTrackerTicketId("acme/widget#9")).toBe(true);
    expect(isRealTrackerTicketId("GH-18")).toBe(true);
    expect(isRealTrackerTicketId("PROJ-12")).toBe(true);
    expect(isRealTrackerTicketId("demo-local")).toBe(false);
  });

  it("issueToTicket mints owner/repo#N", () => {
    const ticket = issueToTicket({
      issue: {
        number: 4,
        title: "T",
        body: "B",
        state: "open",
        html_url: "https://github.com/o/r/issues/4",
        labels: [],
      },
    });
    expect(ticket.id).toBe("o/r#4");
    expect(ticket.repoUrl).toContain("o/r");
  });
});
