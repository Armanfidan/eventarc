import { upgrade } from "../../../apps/api/src/upgrade";
import { connect, migrateLocal } from "./index";
import { seed } from "./demo";
const action = process.argv[2];
const db = connect();
try {
  if (action === "migrate") await migrateLocal(db);
  else if (action === "seed" || action === "reset") await seed(db, action === "reset");
  else throw new Error("Expected migrate, seed or reset");
  await upgrade(db);
  console.log("Local demo database:", action, "complete");
} finally {
  await db.$client.end();
}
