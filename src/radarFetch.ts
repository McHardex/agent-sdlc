/**
 * Read public feeds. No API keys, no other environment's files.
 * A dead source is an empty list. The improvement cycle still runs.
 */
import { MIN_READ, pickRadar, readableText, type RadarHeadline, type RadarRaw } from "./radar.ts";

const TIMEOUT_MS = 7_000;

export function parseHn(body: string): RadarRaw[] {
  let data: { hits?: { title?: string; url?: string; story_text?: string }[] };
  try {
    data = JSON.parse(body) as typeof data;
  } catch {
    return [];
  }
  if (!Array.isArray(data.hits)) return [];
  return data.hits.map((hit) => ({
    source: "hn",
    title: hit.title ?? "",
    url: hit.url ?? "",
    summary: hit.story_text ?? "",
  }));
}

export function parseArxiv(body: string): RadarRaw[] {
  return body
    .split("<entry>")
    .slice(1)
    .map((entry) => {
      const title = entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "";
      const url = entry.match(/<id>([\s\S]*?)<\/id>/)?.[1] ?? "";
      const summary = entry.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] ?? "";
      return { source: "arxiv", title, url, summary };
    });
}

export function parseGithub(body: string): RadarRaw[] {
  let data: { items?: { full_name?: string; html_url?: string; description?: string }[] };
  try {
    data = JSON.parse(body) as typeof data;
  } catch {
    return [];
  }
  if (!Array.isArray(data.items)) return [];
  return data.items.map((item) => ({
    source: "github",
    title: item.full_name ?? "",
    url: item.html_url ?? "",
    summary: item.description ?? "",
  }));
}

const FEEDS: { url: string; parse: (body: string) => RadarRaw[] }[] = [
  {
    url: "https://hn.algolia.com/api/v1/search_by_date?query=cursor%20OR%20%22coding%20agent%22%20OR%20%22cloud%20agent%22&tags=story&hitsPerPage=15",
    parse: parseHn,
  },
  {
    url: "https://export.arxiv.org/api/query?search_query=all:%22coding%20agent%22&start=0&max_results=8&sortBy=submittedDate&sortOrder=descending",
    parse: parseArxiv,
  },
  {
    url: "https://api.github.com/search/repositories?q=coding+agent+in:description&sort=updated&order=desc&per_page=8",
    parse: parseGithub,
  },
];

function githubReadmeUrl(url: string): string {
  const match = url.match(/^https?:\/\/github\.com\/([^/]+)\/([^/#?]+)/i);
  if (!match?.[1] || !match[2]) return "";
  return `https://api.github.com/repos/${match[1]}/${match[2]}/readme`;
}

async function fetchText(url: string, fetchImpl: typeof fetch, accept: string): Promise<string> {
  if (!/^https?:\/\//i.test(url)) return "";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      headers: { accept, "user-agent": "agent-sdlc" },
    });
    if (!response.ok) return "";
    const type = response.headers.get("content-type") ?? "";
    if (/pdf|image|audio|video|octet-stream/i.test(type)) return "";
    return (await response.text()).slice(0, 100_000);
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

/** Use a real summary when the feed has one. Otherwise read the article or the GitHub README. */
export async function ensureRead(row: RadarRaw, fetchImpl: typeof fetch): Promise<RadarRaw> {
  const summary = readableText(row.summary);
  if (summary.length >= MIN_READ) return { ...row, summary, body: row.summary, readAs: "summary" };
  const readme = githubReadmeUrl(row.url);
  const article = readme
    ? await fetchText(readme, fetchImpl, "application/vnd.github.raw")
    : await fetchText(row.url, fetchImpl, "text/html, text/plain");
  if (readableText(article).length >= MIN_READ) {
    return { ...row, summary: article, body: article, readAs: "article" };
  }
  return { ...row, summary, body: row.summary, readAs: "summary" };
}

async function readFeed(
  feed: (typeof FEEDS)[number],
  fetchImpl: typeof fetch,
): Promise<{ ok: boolean; rows: RadarRaw[] }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(feed.url, {
      signal: controller.signal,
      headers: { accept: "application/json, application/xml, text/xml", "user-agent": "agent-sdlc" },
    });
    if (!response.ok) return { ok: false, rows: [] };
    return { ok: true, rows: feed.parse(await response.text()) };
  } catch {
    return { ok: false, rows: [] };
  } finally {
    clearTimeout(timer);
  }
}

export async function collectRadar(input: {
  skipIds?: string[];
  fetchImpl?: typeof fetch;
} = {}): Promise<{ headlines: RadarHeadline[]; sourcesOk: number }> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const settled = await Promise.all(FEEDS.map((feed) => readFeed(feed, fetchImpl)));
  const rows = settled.flatMap((batch) => batch.rows);
  const read = await Promise.all(rows.map((row) => ensureRead(row, fetchImpl)));
  return {
    headlines: pickRadar({
      raw: read,
      ...(input.skipIds ? { skipIds: input.skipIds } : {}),
    }),
    sourcesOk: settled.filter((batch) => batch.ok).length,
  };
}
