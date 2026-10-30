import { Inngest } from "inngest";

// The ID ensures Inngest remembers your system's state across server restarts
export const inngest = new Inngest({ id: "agent-sdlc-control-plane" });
