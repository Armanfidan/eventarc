import "dotenv/config";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import * as schema from "./schema";

const local = "postgres://eventarc:eventarc_local@127.0.0.1:55432/eventarc_dev";
export function ensureLocal(url: string, mode = process.env.NODE_ENV) {
  if (mode === "production" || url !== local)
    throw new Error("Demo requires the disposable eventarc_dev database on local port 55432.");
}
export function connect() {
  const url = process.env.DATABASE_URL ?? local;
  ensureLocal(url);
  const test = process.env.EVENTARC_TEST_DATABASE;
  if (test && !/^eventarc_test_[a-f0-9]{32}$/.test(test))
    throw Error("Invalid local test database");
  const pool = new Pool({
    connectionString: test ? url.replace("/eventarc_dev", `/${test}`) : url,
    connectionTimeoutMillis: 2000,
  });
  return drizzle(pool, { schema });
}
export type Database = ReturnType<typeof connect>;
export function migrateLocal(db: Database) {
  return migrate(db, {
    migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)),
    migrationsSchema: "eventarc_demo_history",
  });
}

// API and worker only. Local seed, reset, migration and test commands never use this URL.
export function connectRuntime(): Database {
  const connectionString = process.env.EVENTARC_DATABASE_URL;
  if (process.env.EVENTARC_TEST_DATABASE) return connect();
  if (!connectionString) {
    if (process.env.NODE_ENV === "production") throw Error("Missing EVENTARC_DATABASE_URL");
    return connect();
  }
  const url = new URL(connectionString);
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.pathname === "/eventarc_dev")
    throw Error("Expected a dedicated runtime PostgreSQL database");
  return drizzle(new Pool({ connectionString, connectionTimeoutMillis: 5000 }), { schema });
}
