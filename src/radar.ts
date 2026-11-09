/**
 * Trend radar for a frontend and fullstack engineer building software with agents.
 * The article or its summary is read before anything is listed. The title is not evidence.
 * Robotics, 3D worlds, video generation, and other fields stay out.
 * At most three strongest reads, plus one wildcard that is still this kind of work.
 * Trends never become an improvement card.
 */
export type RadarRaw = {
  source: string;
  title: string;
  url: string;
  summary: string;
  /** Text that was actually read. Title-only items leave this empty. */
  body?: string;
  readAs?: "summary" | "article";
};

export type RadarHeadline = {
  id: string;
  source: string;
  title: string;
  url: string;
  summary: string;
  /** Set only after the article or summary is about building software with agents. */
  why: string;
  /** The fourth slot: still verified, and a different angle when one exists. */
  wildcard?: boolean;
};

const TOP_COUNT = 3;
export const MIN_READ = 240;

const OFF_DOMAIN = [
  /\brobots?\b|\brobotics\b/i,
  /3d (creation|scene|object|world|benchmark)/i,
  /open worlds?/i,
  /video generation/i,
  /\bembodied\b/i,
  /protein|genome|molecule/i,
  /autonomous (vehicle|driving|drone)/i,
];

const PRACTICE: { label: string; pattern: RegExp }[] = [
  { label: "coding agents", pattern: /coding agents?/i },
  { label: "cloud agents", pattern: /cloud agents?/i },
  { label: "agent harnesses", pattern: /agent harness|agent framework|agent sdk/i },
  { label: "MCP", pattern: /\bmcp\b|model context protocol/i },
  { label: "pull requests", pattern: /pull requests?/i },
  { label: "frontend engineering", pattern: /front-?end|fullstack|full-stack/i },
  { label: "the editor", pattern: /code editor|\bide\b|workstation/i },
];

const AGENT_WORD = /\bagents?\b|agentic coding|\bmcp\b|model context protocol/i;
const SOFTWARE_WORD = /software|codebase|repositor(y|ies)|pull requests?|front-?end|fullstack|full-stack|code editor|\bide\b|workstation|\bcode\b/i;

function clean(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function readableText(value: string): string {
  return clean(
    value
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&#x2F;/gi, "/")
      .replace(/&quot;/gi, "\"")
      .replace(/&amp;/gi, "&")
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">"),
  );
}

/** Card text: no markdown markers, no pasted URLs, no emoji. */
function plainProse(value: string): string {
  return clean(
    value
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/^>\s?/gm, "")
      .replace(/\[!(?:NOTE|WARNING|TIP|IMPORTANT|CAUTION)\]/gi, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/[*_`]+/g, "")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\(\s*\)/g, "")
      .replace(/\s+,/g, ",")
      .replace(/[\u{1F300}-\u{1FAFF}]/gu, ""),
  );
}

function clip(text: string, max: number): string {
  const value = clean(text);
  if (value.length <= max) return value;
  const cut = value.slice(0, max).replace(/\s+\S*$/, "");
  return cut || value.slice(0, max);
}

const GENERIC_HEADING = /^(quick start|installation|overview|usage|features|readme|about|getting started|introduction|why\b.*)$/i;

function humanTitle(title: string, read: string): string {
  const fallback = clean(title).slice(0, 180);
  if (!/^[^/\s]+\/[^/\s]+$/.test(fallback)) return fallback;
  const repo = fallback.split("/")[1] ?? "";
  const headingRaw =
    read.match(/^#{1,6}[ \t]+(.+)$/m)?.[1] ??
    read.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ??
    "";
  const heading = clean(headingRaw.replace(/<[^>]+>/g, " ").replace(/[*_`]/g, "").replace(/[\u{1F300}-\u{1FAFF}]/gu, ""));
  const section = !heading || GENERIC_HEADING.test(heading);
  const namedRepo = heading.toLowerCase() === repo.toLowerCase();
  if (!section && !namedRepo && heading.split(/\s+/).length >= 2 && heading.length <= 80) return heading;
  const tagline = clean((read.match(/\*\*([^*]{8,90})\*\*/)?.[1] ?? "").replace(/[*_`]/g, ""));
  const blurb = [...read.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((match) => clean((match[1] ?? "").replace(/<[^>]+>/g, " ")))
    .find((text) => text.length >= 24) ?? "";
  const line = (tagline || blurb.split(/(?<=\.)\s/)[0] || "").replace(/\.$/, "");
  if (!section && heading && line.length >= 12) return clip(`${heading}: ${line}`, 110);
  const prose = plainProse(readableText(read)).replace(new RegExp(`^${repo}\\s+`, "i"), "");
  const sentence = prose.match(/[A-Za-z][^.]{40,180}\./);
  if (sentence) return clip(sentence[0].replace(/\.$/, ""), 110);
  return heading || fallback;
}

function slug(text: string): string {
  const out = clean(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return out || "item";
}

function httpUrl(url: string): string {
  return /^https?:\/\//i.test(url.trim()) ? url.trim() : "";
}

function offDomain(text: string): boolean {
  return OFF_DOMAIN.some((pattern) => pattern.test(text));
}

function substantiated(text: string, pattern: RegExp): boolean {
  return pattern.test(text.slice(0, 900));
}

/** Labels the body actually supports. A hit that only appears in the title is ignored. */
export function practiceLabels(text: string): string[] {
  if (!AGENT_WORD.test(text) || !SOFTWARE_WORD.test(text)) return [];
  return PRACTICE.filter((item) => substantiated(text, item.pattern)).map((item) => item.label);
}

function judgeRead(item: RadarRaw): { headline: RadarHeadline; labels: string[] } | undefined {
  const sourceText = item.body || item.summary;
  const title = humanTitle(item.title, sourceText);
  const url = httpUrl(item.url);
  const read = plainProse(readableText(sourceText));
  if (!title || !url || read.length < MIN_READ) return undefined;
  if (offDomain(title) || offDomain(read.slice(0, 900))) return undefined;
  const labels = practiceLabels(read);
  const core = labels.some((label) => label === "coding agents" || label === "cloud agents" || label === "agent harnesses");
  if (!core) return undefined;
  const readAs = item.readAs === "article" ? "article" : "summary";
  return {
    labels,
    headline: {
      id: `radar:${slug(title)}`,
      source: clean(item.source).slice(0, 40) || "web",
      title,
      url,
      summary: read.slice(0, 320),
      why: `Verified from the ${readAs}: it is about ${labels.join(", ")}.`,
    },
  };
}

/**
 * Listable only when the article or summary is about building software with agents.
 * A matching title with nothing read does not count. An off-domain subject does not count.
 */
export function verifyTrend(item: RadarRaw): RadarHeadline | undefined {
  return judgeRead(item)?.headline;
}

export function isVerifiedHeadline(value: unknown): value is RadarHeadline {
  if (!value || typeof value !== "object") return false;
  const row = value as RadarHeadline;
  return Boolean(
    row.id &&
      row.title &&
      row.source &&
      typeof row.why === "string" &&
      row.why.startsWith("Verified from the ") &&
      httpUrl(row.url),
  );
}

export function pickRadar(input: { raw: RadarRaw[]; skipIds?: string[] }): RadarHeadline[] {
  const skip = new Set(input.skipIds ?? []);
  const ranked: (RadarHeadline & { weight: number; labels: string[] })[] = [];
  for (const item of input.raw) {
    const judged = judgeRead(item);
    if (!judged || skip.has(judged.headline.id) || ranked.some((row) => row.id === judged.headline.id)) continue;
    ranked.push({ ...judged.headline, weight: judged.labels.length, labels: judged.labels });
  }
  ranked.sort((a, b) => b.weight - a.weight || a.title.localeCompare(b.title));
  const top = ranked.slice(0, TOP_COUNT);
  const covered = new Set(top.flatMap((row) => row.labels));
  const rest = ranked.slice(TOP_COUNT);
  const wildcard =
    rest.find((row) => row.labels.some((label) => !covered.has(label))) ?? rest[0];
  const chosen = wildcard ? [...top, { ...wildcard, wildcard: true as const }] : top;
  return chosen.map(({ weight: _weight, labels: _labels, ...headline }) => headline).filter(isVerifiedHeadline);
}
