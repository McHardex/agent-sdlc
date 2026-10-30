/** Fake MeetingPort — replace with Notion/Granola/etc. when available. */
import type { MeetingPort } from "./ports.ts";

export const meeting: MeetingPort = {
  async listRecent() {
    return [
      {
        id: "MEET-1",
        title: "Sandbox standup",
        heldAt: "2026-10-30T09:00:00.000Z",
        body: [
          "Discussed homepage copy.",
          "Action: Change the homepage title to Hello from meeting",
          "Nice to have later: dark mode (not an action).",
          "- [ ] Add a one-line README note that the title comes from the meeting",
        ].join("\n"),
      },
    ];
  },
};
