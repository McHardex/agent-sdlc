/**
 * Append recurring review nits into factory-review-lessons.md so future
 * coder briefs and Judge context see them.
 */
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { managerLlmObject } from "./managerLlm.ts";
import { log } from "./log.ts";

const DEFAULT_LESSONS_REL = "docs/factory-review-lessons.md";

const LessonDecideSchema = z.object({
  shouldAppend: z.boolean(),
  /** One short durable rule, or empty when shouldAppend=false. */
  lesson: z.string().default(""),
  reason: z.string().default(""),
});

function fingerprint(text: string): string {
  return createHash("sha256").update(text.trim().toLowerCase()).digest("hex").slice(0, 12);
}

function lessonsPath(cwd = process.cwd()): string {
  return path.join(cwd, DEFAULT_LESSONS_REL);
}

async function ensureLessonsFile(file: string): Promise<void> {
  try {
    await fs.access(file);
  } catch {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(
      file,
      [
        "# Factory review lessons",
        "",
        "Auto-appended durable nits from human / bot PR review.",
        "Coder briefs and review judges may cite this file.",
        "",
      ].join("\n"),
      "utf8",
    );
  }
}

/** True if an identical or near-identical lesson fingerprint already exists. */
async function alreadyHas(file: string, fp: string): Promise<boolean> {
  try {
    const body = await fs.readFile(file, "utf8");
    return body.includes(`<!-- fp:${fp} -->`);
  } catch {
    return false;
  }
}

/**
 * Decide whether a review comment is a durable lesson and append it.
 * Skips one-offs; dedupes by fingerprint.
 */
export async function maybeAppendReviewLesson(input: {
  comment: string;
  ticketId?: string;
  prUrl?: string;
  cwd?: string;
}): Promise<{ appended: boolean; lesson?: string }> {
  // Hermetic vitest: skip live Manager LLM unless forced.
  if (
    process.env.VITEST === "true" &&
    process.env.AGENT_SDLC_FORCE_LESSONS !== "1"
  ) {
    return { appended: false };
  }

  const comment = input.comment.trim();
  if (comment.length < 12) return { appended: false };

  let decision: z.infer<typeof LessonDecideSchema>;
  try {
    decision = await managerLlmObject({
      system: [
        "You turn recurring PR review nits into durable factory lessons.",
        "shouldAppend=true only for reusable process/style/safety rules that future PRs should follow.",
        "shouldAppend=false for ticket-specific bugs, one-off typos, or praise.",
        "lesson: one short imperative sentence (no ticket ids).",
        "Return JSON { shouldAppend, lesson, reason }.",
      ].join("\n"),
      schema: LessonDecideSchema,
      user: [
        input.ticketId ? `Ticket: ${input.ticketId}` : null,
        input.prUrl ? `PR: ${input.prUrl}` : null,
        "",
        "Review comment:",
        comment.slice(0, 2000),
      ]
        .filter(Boolean)
        .join("\n"),
    });
  } catch (error) {
    const err = error instanceof Error ? error.message : String(error);
    log.warn("lessons", "Lesson Ask failed", { err: err.slice(0, 120) });
    return { appended: false };
  }

  const lesson = (decision.lesson ?? "").trim();
  if (!decision.shouldAppend || !lesson) return { appended: false };

  const file = lessonsPath(input.cwd);
  await ensureLessonsFile(file);
  const fp = fingerprint(lesson);
  if (await alreadyHas(file, fp)) {
    log.info("lessons", "Lesson already present", { fp });
    return { appended: false, lesson };
  }

  const stamp = new Date().toISOString().slice(0, 10);
  const block = [
    "",
    `## ${stamp} <!-- fp:${fp} -->`,
    "",
    `- ${lesson}`,
    input.ticketId || input.prUrl
      ? `  - source: ${[input.ticketId, input.prUrl].filter(Boolean).join(" · ")}`
      : null,
    "",
  ]
    .filter((l) => l !== null)
    .join("\n");

  await fs.appendFile(file, block, "utf8");
  log.info("lessons", "Appended review lesson", {
    fp,
    lesson: lesson.slice(0, 80),
  });
  return { appended: true, lesson };
}

/** Read lessons file for injection into briefs (capped). */
export async function readReviewLessons(
  cwd = process.cwd(),
  maxChars = 3000,
): Promise<string> {
  try {
    const body = await fs.readFile(lessonsPath(cwd), "utf8");
    return body.trim().slice(0, maxChars);
  } catch {
    return "";
  }
}
