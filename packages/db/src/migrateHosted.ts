import { Pool } from "pg";
import { databaseOptions } from "./settings";
import { migrateHosted, verifyHosted } from "./hosted";
const pool = new Pool(databaseOptions());
try {
  const count = await migrateHosted(pool);
  await verifyHosted(pool);
  console.log("Applied hosted migrations", count);
} finally {
  await pool.end();
}
