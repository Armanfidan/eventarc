import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { upgrade } from "../../../apps/api/src/upgrade";
import { seed } from "./demo";
import { connect, migrateLocal } from "./index";

// Keep the sample organisations and all writes isolated from the local workspace.
const admin = connect();
const name = `eventarc_test_${randomUUID().replaceAll("-", "")}`;
await admin.$client.query(`create database ${name}`);
process.env.EVENTARC_TEST_DATABASE = name;
const db = connect();
try {
  await migrateLocal(db);
  await seed(db);
  await upgrade(db);
  // The venue walkthrough explicitly assigns the demo tasks to Alex.
  await db.$client.query(
    `update template_items set spec=spec||jsonb_build_object('members',jsonb_build_array('11111111-1111-4111-8111-111111111110'::text)) where org='aya' and version in (select id from blueprint_versions where org='aya' and name='Venue confirmation')`,
  );
  const [command, ...args] = process.argv.slice(2);
  const child = spawnSync(command, args, { stdio: "inherit" });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
} finally {
  await db.$client.end();
  await admin.$client.query(`drop database ${name} with (force)`);
  await admin.$client.end();
}
