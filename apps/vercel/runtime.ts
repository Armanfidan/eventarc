import { attachDatabasePool } from "@vercel/functions";
import { runtime } from "../api/src/config";
import { createWorker } from "../worker/src/tick";
import { connectRuntime } from "../../packages/db/src";
import { verifyHosted } from "../../packages/db/src/hosted";

if (!runtime.hosted) throw Error("Hosted configuration required");
const db = connectRuntime();
attachDatabasePool(db.$client);
let verification: Promise<void> | undefined;
export async function database() {
  verification ??= verifyHosted(db.$client).catch((error) => {
    verification = undefined;
    throw error;
  });
  await verification;
  return db;
}

export async function runJobs(scheduled: boolean) {
  const deadline = Date.now() + (scheduled ? 220_000 : 30_000);
  const worker = createWorker(await database());
  try {
    await worker.tick(scheduled, () => Date.now() >= deadline, scheduled ? 100 : 10);
  } finally {
    worker.close();
  }
}
