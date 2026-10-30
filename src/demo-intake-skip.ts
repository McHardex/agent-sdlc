import { pollAndSendTickets } from "./intake.ts";
import { tracker } from "./tracker.ts";
import { memory } from "./memory.ts";

const assigned = await tracker.listAssigned();
const jobs = await memory.listJobs();
const result = await pollAndSendTickets();

console.log(
  "assigned",
  assigned.map((t) => t.id),
);
console.log(
  "blocking jobs",
  jobs
    .filter((j) =>
      ["running", "pr_opened", "needs_you"].includes(j.status),
    )
    .map((j) => ({ ticketId: j.ticketId, status: j.status })),
);
console.log("poll result", result);
