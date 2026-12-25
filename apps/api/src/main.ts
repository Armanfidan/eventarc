import { connect } from "../../../packages/db/src";
import { buildApp } from "./app";
const db = connect();
const app = await buildApp(db, true);
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    await app.close();
    await db.$client.end();
  });
}
await app.listen({ port: Number(process.env.API_PORT ?? 3100), host: "127.0.0.1" });
