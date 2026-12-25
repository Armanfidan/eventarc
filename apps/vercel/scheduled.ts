import { handleSchedule } from "@vercel/schedules";
import { runJobs } from "./runtime";

export const POST = handleSchedule(async () => {
  await runJobs(true);
});
