import { runtime } from "./config";
import { connectRuntime } from "../../../packages/db/src";
import { buildApp } from "./app";
const db = connectRuntime();
const app = await buildApp(db, true);
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    await app.close();
    await db.$client.end();
  });
}
await app.listen({ port: runtime.port, host: runtime.host });
