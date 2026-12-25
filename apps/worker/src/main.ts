import { runtime } from "../../api/src/config";
import { createWorker } from "./tick";
import { verifyHosted } from "../../../packages/db/src/hosted";
import { connectRuntime } from "../../../packages/db/src";
const db = connectRuntime();
if (runtime.hosted) await verifyHosted(db.$client);
const worker = createWorker(db);
let nextScan = 0;
console.log("Worker ready");
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    stopping = true;
  });
while (!stopping) {
  try {
    const scan = Date.now() >= nextScan;
    await worker.tick(scan, () => stopping);
    if (scan) nextScan = Date.now() + 15000;
  } catch {
    console.error("Background delivery unavailable");
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
worker.close();
await db.$client.end();
