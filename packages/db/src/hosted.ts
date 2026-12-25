import { fileURLToPath } from "node:url";
import { readMigrationFiles } from "drizzle-orm/migrator";
import type { Pool, PoolClient } from "pg";

function migrations() {
  const rows = readMigrationFiles({
    migrationsFolder:
      process.env.VERCEL === "1"
        ? "packages/db/migrations"
        : fileURLToPath(new URL("../migrations", import.meta.url)),
  });
  // Keep applied pilot migrations immutable. Only the initial access migration seeds tenants.
  const access = rows[1];
  const sql = access.sql.join("\n").split("\n");
  const clean = sql.filter((line) => !/^INSERT INTO (users|organisations|memberships) /.test(line));
  if (sql.length - clean.length !== 3) throw Error("Review the hosted baseline");
  access.sql = [clean.join("\n")];
  return rows;
}

async function checkHistory(db: Pool | PoolClient, allowPending: boolean) {
  const expected = migrations();
  const { rows } = await db.query("select version,hash from eventarc_migrations order by version");
  if (
    rows.some(
      (row, i) =>
        Number(row.version) !== expected[i]?.folderMillis || row.hash !== expected[i].hash,
    )
  )
    throw Error("Unrecognised hosted migration history");
  const pending = expected.slice(rows.length);
  if (!allowPending && pending.length) throw Error("Pending hosted migrations");
  return pending;
}

export async function verifyHosted(pool: Pool) {
  await checkHistory(pool, false);
  if (
    (await pool.query("select 1 from users where id='11111111-1111-4111-8111-111111111110'"))
      .rowCount
  )
    throw Error("Unexpected pilot identity");
}

export async function migrateHosted(pool: Pool) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local lock_timeout='10s'");
    await c.query("select pg_advisory_xact_lock(90215)");
    const {
      rows: [db],
    } = await c.query(
      "select current_database() name, to_regclass('eventarc_migrations') ledger, to_regnamespace('eventarc_demo_history') pilot",
    );
    if (db.pilot || db.name === "eventarc_dev") throw Error("Refusing a pilot database");
    if (
      !db.ledger &&
      (await c.query("select from pg_tables where schemaname in ('public','demo') limit 1"))
        .rowCount
    )
      throw Error("First migration requires an empty dedicated database");
    await c.query(
      "create table if not exists eventarc_migrations(version bigint primary key, hash text not null, applied timestamptz default now())",
    );
    const pending = await checkHistory(c, true);
    for (const m of pending) {
      for (const sql of m.sql) if (sql.trim()) await c.query(sql);
      await c.query("insert into eventarc_migrations(version,hash) values($1,$2)", [
        m.folderMillis,
        m.hash,
      ]);
    }
    if (
      !db.ledger &&
      (await c.query("select from users union all select from organisations")).rowCount
    )
      throw Error("Unexpected seed data");
    await c.query("commit");
    return pending.length;
  } catch (err) {
    await c.query("rollback");
    throw err;
  } finally {
    c.release();
  }
}
