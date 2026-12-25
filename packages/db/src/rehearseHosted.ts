// Never accept a URL or database name from the caller. Use the local Compose cluster only.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { connect } from "./index";
import { migrateHosted, verifyHosted } from "./hosted";
import { resolveIdentity } from "../../../apps/api/src/identity";
import { jpeg } from "../../../apps/api/src/profile";
import sharp from "sharp";

const admin = connect().$client;
const prefix = `arc_hosted_${randomUUID().replaceAll("-", "")}`;
const archive = `/tmp/${prefix}.dump`;
const created = new Map<string, Pool>();
async function temporary(suffix: "source" | "restore") {
  const database = `${prefix}_${suffix}`;
  await admin.query(`create database ${database}`);
  const pool = new Pool({
    host: "127.0.0.1",
    port: 55432,
    user: "eventarc",
    password: "eventarc_local",
    database,
  });
  created.set(database, pool);
  return pool;
}
function run(script: "backup" | "restore", suffix: "source" | "restore") {
  const name = `${prefix}_${suffix}`;
  assert(created.has(name));
  execFileSync(
    "docker-compose",
    [
      "exec",
      "-T",
      "-e",
      "PGUSER=eventarc",
      "-e",
      `PGDATABASE=${name}`,
      "db",
      "sh",
      "-s",
      "--",
      archive,
    ],
    {
      input: readFileSync(new URL(`../${script}.sh`, import.meta.url)),
      stdio: "pipe",
    },
  );
}
try {
  const source = await temporary("source");
  const dest = await temporary("restore");
  assert((await migrateHosted(source)) > 0);
  assert.equal(await migrateHosted(source), 0);
  await verifyHosted(source);
  assert.equal((await source.query("select * from organisations")).rowCount, 0);
  const c = await source.connect();
  const login = {
    issuer: "https://issuer.example.org",
    subject: "person",
    email: "test@example.org",
    name: "Test",
  };
  try {
    await c.query("begin");
    const actor = await resolveIdentity(c, login, true);
    assert.notEqual(actor, login.subject);
    assert.equal(await resolveIdentity(c, login, true), actor);
    assert.notEqual(
      await resolveIdentity(
        c,
        { ...login, issuer: "https://other.example.org", email: "other@example.org" },
        true,
      ),
      actor,
    );
    await c.query("insert into sessions values('dummy',$1,now()+interval '1 hour')", [actor]);
    await c.query("commit");
    await c.query("begin");
    await assert.rejects(resolveIdentity(c, { ...login, subject: "different" }, true), {
      code: "23505",
    });
    await c.query("rollback");
  } finally {
    c.release();
  }
  const photo = await sharp({ create: { width: 32, height: 32, channels: 3, background: "navy" } })
    .jpeg()
    .toBuffer();
  const stored = await jpeg(`data:image/jpeg;base64,${photo.toString("base64")}`, 600000);
  await source.query("insert into organisations values('test','Test')");
  await source.query("insert into event_images(org,jpeg) values('test',$1)", [stored]);
  run("backup", "source");
  assert.throws(() => run("backup", "source"));
  run("restore", "restore");
  assert.throws(() => run("restore", "restore"));
  await verifyHosted(dest);
  assert.equal((await dest.query("select from oidc_identities")).rowCount, 2);
  assert.equal((await dest.query("select from sessions")).rowCount, 0);
  assert.deepEqual((await dest.query("select jpeg from event_images")).rows[0].jpeg, stored);
  await dest.query(
    "update eventarc_migrations set hash='modified' where version=(select max(version) from eventarc_migrations)",
  );
  await assert.rejects(migrateHosted(dest), /history/);
  console.log(
    "Passed hosted bootstrap, repeat migration, identity isolation, backup, restore, media, session exclusion and migration drift checks.",
  );
} finally {
  for (const [name, pool] of created) {
    await pool.end();
    await admin.query(`drop database ${name} with (force)`);
  }
  await admin.end();
  execFileSync("docker-compose", ["exec", "-T", "db", "rm", "-f", archive]);
}
