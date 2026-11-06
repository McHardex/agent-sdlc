/**
 * Pull coding action items out of meeting notes.
 * Rules today; Judge can replace this later.
 */
import type { MeetingNote, Ticket } from "./ports.ts";

const DEFAULT_REPO =
  "https://github.com/housinganywhere/agent-sdlc-sandbox.git";

/** Lines that look like assigned work (Action: … or unchecked markdown todos). */
export function extractActionLines(body: string): string[] {
  const lines = body
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const actions: string[] = [];
  for (const line of lines) {
    const action = line.match(/^Action:\s*(.+)$/i);
    if (action) {
      actions.push(action[1].trim());
      continue;
    }
    const todo = line.match(/^- \[[ ]\]\s*(.+)$/);
    if (todo) {
      actions.push(todo[1].trim());
    }
  }
  return actions;
}

export function meetingToTickets({
  note,
  repoUrl = process.env.TRACKER_DEFAULT_REPO_URL?.trim() || DEFAULT_REPO,
}: {
  note: MeetingNote;
  repoUrl?: string;
}): Ticket[] {
  return extractActionLines(note.body).map((task, index) => ({
    id: `${note.id}-A${index + 1}`,
    title: task,
    body: task,
    repoUrl,
    url: undefined,
  }));
}

export function meetingsToTickets({
  notes,
  repoUrl,
}: {
  notes: MeetingNote[];
  repoUrl?: string;
}): Ticket[] {
  return notes.flatMap((note) => meetingToTickets({ note, repoUrl }));
}
