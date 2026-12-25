import { describe } from "./openapi";
import { readFile, writeFile } from "node:fs/promises";
import openapiTS, { astToString } from "openapi-typescript";
import { connect } from "../../../packages/db/src";
import { buildApp } from "./app";
const db = connect();
const app = await buildApp(db);
const spec = `${JSON.stringify(describe(JSON.parse(JSON.stringify(app.swagger()))), null, 2)}\n`;
const types = astToString(await openapiTS(JSON.parse(spec)));
for (const [name, value] of Object.entries({ "openapi.json": spec, "api.d.ts": types })) {
  const path = `packages/contracts/${name}`;
  if (process.argv.includes("--check")) {
    if ((await readFile(path, "utf8")) !== value)
      throw new Error("Contract changed. Run pnpm contract.");
  } else await writeFile(path, value);
}
await app.close();
await db.$client.end();
