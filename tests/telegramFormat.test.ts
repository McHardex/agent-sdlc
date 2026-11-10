import { describe, expect, it } from "vitest";
import {
  bold,
  chunkTelegramHtml,
  openListSpacing,
  code,
  esc,
  htmlToPlain,
  labeledUrl,
  linkLabelForUrl,
  section,
  truncateTelegramHtml,
} from "../src/telegramFormat.ts";

describe("telegramFormat", () => {
  it("escapes user text inside bold/code", () => {
    expect(bold("a <b> x")).toBe("<b>a &lt;b&gt; x</b>");
    expect(code("GH-1")).toBe("<code>GH-1</code>");
    expect(esc("a&b")).toBe("a&amp;b");
  });

  it("labels any URL dynamically", () => {
    expect(linkLabelForUrl("https://github.com/a/b/pull/39")).toBe("PR #39");
    expect(linkLabelForUrl("https://github.com/a/b/issues/30")).toBe(
      "Issue #30",
    );
    expect(
      linkLabelForUrl(
        "https://cursor.com/agents/bc-447c07fa-b702-49e2-bc84-f6b26ef6039d",
      ),
    ).toBe("Cloud coding agent");
    expect(labeledUrl("https://github.com/a/b/pull/39")).toContain("PR #39");
    expect(labeledUrl("https://example.com/status")).toContain("example.com");
  });

  it("chunks long HTML on card boundaries instead of dropping the tail", () => {
    const cards = Array.from({ length: 6 }, (_, i) =>
      `<b>${i + 1}</b>\ncard ${i + 1} ${"x".repeat(200)}`,
    ).join("\n\n");
    const chunks = chunkTelegramHtml(cards, 700);
    expect(chunks.length).toBeGreaterThan(1);
    const joined = chunks.join("\n\n");
    expect(joined).toContain("<b>1</b>");
    expect(joined).toContain("<b>6</b>");
  });

  it("opens a blank line between tight bullets", () => {
    expect(openListSpacing("• One\n• Two\n\n• Three")).toBe(
      "• One\n\n• Two\n\n• Three",
    );
  });

  it("strips HTML for plain adapters", () => {
    expect(htmlToPlain(`${section("Next")}\n${bold("Go")}`)).toBe("Next\nGo");
  });

  it("truncates HTML without leaving a broken <a> tag", () => {
    const long = `${"x".repeat(100)}<a href="https://example.com/pull/1">PR #1</a>`;
    const cut = truncateTelegramHtml(long + long + long, 120);
    expect(cut).not.toMatch(/<a[^>]*$/);
    const opens = (cut.match(/<a\b/g) ?? []).length;
    const closes = (cut.match(/<\/a>/g) ?? []).length;
    expect(opens).toBe(closes);
  });
});
