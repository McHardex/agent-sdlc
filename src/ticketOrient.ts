/**
 * Ticket orientation brief — simple English + reference links (listed + summarized).
 * Judge chooses orient vs clear; Manager writes the brief. Not Matt teach.
 */
import { z } from "zod";
import { log } from "./log.ts";
import { managerLlmObject } from "./managerLlm.ts";

const ORIENT_MARK = "## Orient";
const SETTLED_MARK = "## Orient settled";

const OrientBriefSchema = z.object({
  briefMarkdown: z.string(),
  summary: z.string(),
});

export type OrientBrief = z.infer<typeof OrientBriefSchema>;

export type LinkDigest = {
  url: string;
  summary: string;
  fetched: boolean;
};

export function shouldSkipOrient(text: string): boolean {
  return (
    /##\s*Human answer\b/i.test(text) ||
    /##\s*Orient settled\b/i.test(text)
  );
}

export function orientSettledMarker(): string {
  return SETTLED_MARK;
}

/** Pull http(s) URLs from ticket text (deduped, capped). */
export function extractTicketUrls(text: string, max = 12): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const re = /https?:\/\/[^\s<>\]\)"'`]+/gi;
  for (const m of text.matchAll(re)) {
    let url = m[0]!.replace(/[.,;:!?)]+$/g, "");
    const lower = url.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    found.push(url);
    if (found.length >= max) break;
  }
  return found;
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

/** Best-effort fetch of a public URL for a short text digest. */
export async function digestTicketUrl(url: string): Promise<LinkDigest> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      redirect: "follow",
      headers: {
        Accept: "text/html,text/plain,application/json;q=0.9,*/*;q=0.8",
        "User-Agent": "agent-sdlc-orient/1.0",
      },
    });
    if (!res.ok) {
      return {
        url,
        fetched: false,
        summary: `Could not fetch (HTTP ${res.status}) — open the link if you need it.`,
      };
    }
    const ctype = (res.headers.get("content-type") || "").toLowerCase();
    const raw = await res.text();
    let body = raw;
    if (ctype.includes("html")) body = stripHtml(raw);
    else if (ctype.includes("json")) {
      try {
        body = JSON.stringify(JSON.parse(raw), null, 0);
      } catch {
        body = raw;
      }
    }
    const clipped = body.replace(/\s+/g, " ").trim().slice(0, 1200);
    if (!clipped) {
      return {
        url,
        fetched: false,
        summary: "Fetched but empty — open the link if you need it.",
      };
    }
    return { url, fetched: true, summary: clipped };
  } catch {
    return {
      url,
      fetched: false,
      summary:
        "Could not fetch (auth, blocked, or timeout) — open the link if you need it.",
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function digestTicketUrls(text: string): Promise<LinkDigest[]> {
  const urls = extractTicketUrls(text);
  const out: LinkDigest[] = [];
  for (const url of urls) {
    out.push(await digestTicketUrl(url));
  }
  return out;
}

export function formatOrientAsk(input: {
  briefMarkdown: string;
  ticketPreview: string;
}): string {
  return [
    ORIENT_MARK,
    "",
    "Here is a plain-English brief of this ticket so you can decide or skip ahead.",
    "Reply **got it** / **skip** to continue, or ask a follow-up.",
    "",
    input.briefMarkdown.trim(),
    "",
    "Ticket:",
    input.ticketPreview.replace(/\s+/g, " ").slice(0, 320),
  ].join("\n");
}

/**
 * Produce a simple-English orientation brief + reference digests.
 * Vitest skips live Ask unless AGENT_SDLC_FORCE_ORIENT=1.
 */
export async function produceOrientBrief(input: {
  ticketText: string;
}): Promise<OrientBrief> {
  if (
    process.env.VITEST === "true" &&
    process.env.AGENT_SDLC_FORCE_ORIENT !== "1"
  ) {
    return {
      briefMarkdown: "",
      summary: "vitest-skip",
    };
  }

  const links = await digestTicketUrls(input.ticketText);
  const linkBlock =
    links.length === 0
      ? "(no http(s) links found in the ticket)"
      : links
          .map(
            (l, i) =>
              `${i + 1}. ${l.url}\n   ${l.fetched ? "Digest:" : "Note:"} ${l.summary}`,
          )
          .join("\n");

  try {
    const object = await managerLlmObject({
      system: [
        "You write a short orientation brief for a human operator before coding starts.",
        "Use simple English. Explain what the ticket is asking for and any non-obvious constraints.",
        "Always include a References section that lists EVERY URL from the digests below,",
        "each with a one- or two-sentence summary (use the digest text; if fetch failed, say so and still keep the URL).",
        "Do not invent requirements that are not in the ticket or digests.",
        "Keep the whole brief Telegram-readable (roughly under 1200 words).",
        "Return JSON matching the schema (briefMarkdown + summary).",
      ].join("\n"),
      schema: OrientBriefSchema,
      user: [
        "Ticket:",
        input.ticketText.slice(0, 6000),
        "",
        "Reference digests (url + fetch result):",
        linkBlock,
      ].join("\n"),
    });
    log.info("orient", "Orient brief produced", {
      links: links.length,
      fetched: links.filter((l) => l.fetched).length,
    });
    return {
      briefMarkdown: object.briefMarkdown?.trim() ?? "",
      summary: object.summary?.trim() || "orient-brief",
    };
  } catch (error) {
    const err = error instanceof Error ? error.message : String(error);
    log.warn("orient", "Orient Ask unavailable — fail open", {
      err: err.slice(0, 160),
    });
    // Fail open: no fake brief. Caller treats empty as skip.
    return {
      briefMarkdown: "",
      summary: `orient-fail-open:${err.slice(0, 80)}`,
    };
  }
}
