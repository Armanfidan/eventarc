// Exercise only disposable databases created in this process on the local Compose server.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { buildApp } from "../../../apps/api/src/app";
import { digest, origin, secret } from "../../../apps/api/src/auth";

import { seed } from "./demo";
import { connect, type Database, migrateLocal } from "./index";
import * as schema from "./schema";

const previous = process.argv[2];
if (!previous) throw Error("Supply a trusted, dependency-installed previous release directory");
const load = (file: string) => import(pathToFileURL(resolve(previous, file)).href);
const baseline = await load("apps/api/src/app.ts");
const baselineDb = await load("packages/db/src/index.ts");
const admin = connect();
const prefix = `arc_rehearsal_${randomUUID().replaceAll("-", "")}`;
const created = new Map<string, Database>();
async function temporary(suffix: "source" | "restore") {
  const database = `${prefix}_${suffix}`;
  await admin.$client.query(`create database ${database}`);
  const pool = new Pool({
    host: "127.0.0.1",
    port: 55432,
    user: "eventarc",
    password: "eventarc_local",
    database,
  });
  const db = drizzle(pool, { schema });
  created.set(database, db);
  return { db, database };
}
function postgres(program: "pg_dump" | "pg_restore", database: string, input?: Buffer) {
  assert(created.has(database));
  return execFileSync(
    "docker-compose",
    [
      "exec",
      "-T",
      "db",
      program,
      "-U",
      "eventarc",
      "-d",
      database,
      ...(program === "pg_dump" ? ["-Fc"] : ["--exit-on-error", "--single-transaction"]),
    ],
    { input, maxBuffer: 128 * 1024 * 1024 },
  );
}
const token = secret();
const owner = "11111111-1111-4111-8111-111111111110";
const headers = {
  cookie: `session${origin.slice(-4)}=${token}`,
  origin,
  "x-organisation": "aya",
};
async function snapshot(db: Database) {
  return (
    await db.$client.query(`select organisation,count(distinct e.id) events,count(w.id) items,
 md5(string_agg(row(e.name,e.id,w.id,w.title,w.completed_at,a.actor,w.due_at)::text,',' order by w.id)) fingerprint
 from demo.events e join work_items w on w.event=e.id join assignments a on a.item=w.id and a.org=w.org and a.event=w.event
 group by organisation order by organisation`)
  ).rows;
}
async function smoke(db: Database, build: typeof buildApp, expected: number) {
  const app = await build(db);
  try {
    const reply = await app.inject({ url: "/api/v1/demo/events", headers });
    assert.equal(reply.statusCode, 200);
    assert.equal(reply.json().length, expected);
    const task = reply.json()[0].id;
    assert.equal(
      (await app.inject({ url: `/api/v1/workflow/events/${task}/graph`, headers })).statusCode,
      200,
    );
  } finally {
    await app.close();
  }
}
async function fixture(db: Database) {
  const api: Awaited<ReturnType<typeof buildApp>> = await baseline.buildApp(db);
  try {
    const post = async (path: string, payload: Record<string, unknown>) => {
      const result = await api.inject({
        method: "POST",
        url: `/api/v1/${path}`,
        headers,
        payload,
      });
      assert(result.statusCode < 300, result.body);
      return result.json();
    };
    const steps = Array.from({ length: 150 }, (_, i) => ({
      kind: i % 10 ? "task" : "milestone",
      title: `Stage ${i}`,
      role: null,
      offset: i - 150,
      parent: i % 10 ? i - (i % 10) : null,
      needs: i % 10 > 1 ? [i - 1] : [],
    }));
    const { id: version } = await post("workflow/blueprints", {
      name: "Rehearsal",
      base: null,
      steps,
    });
    await post("workflow/status", { id: version, action: "publish" });
    for (let i = 0; i < 8; i++) {
      const { id } = await post("demo/events", {
        version,
        name: `Rehearsal ${i}`,
        organisation: "aya",
        venue: "Hall",
        day: "2031-03-20",
        cover: 1,
      });
      await post(`demo/events/${id}/activate`, {});
    }
  } finally {
    await api.close();
  }
}
async function measure(db: Database, phase: string) {
  await db.$client.query("analyze");
  const api = await buildApp(db);
  try {
    const times: number[] = [];
    for (let i = 0; i < 8; i++) {
      const start = performance.now();
      const res = await api.inject({ url: "/api/v1/demo/events", headers });
      assert.equal(res.statusCode, 200);
      if (i) times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    const plans = await db.$client.query(
      `explain (analyze,format json) select w.id from work_items w join assignments a on (w.org,w.event,w.id)=(a.org,a.event,a.item)
 where w.org='aya' and (w.completed_at is null or w.review) and a.actor=$1 order by w.due_at limit 20`,
      [owner],
    );
    console.log(phase, {
      workspaceMedianMs: Math.round(times[3]),
      workspaceMaxMs: Math.round(times[6]),
      deadlineQueryMs: plans.rows[0]["QUERY PLAN"][0]["Execution Time"],
    });
  } finally {
    await api.close();
  }
}
try {
  const from = await temporary("source");
  await baselineDb.migrateLocal(from.db);
  await seed(from.db);
  await (await load("apps/api/src/upgrade.ts")).upgrade(from.db);
  await from.db.$client.query("insert into sessions values($1,$2,now()+interval '10 minutes')", [
    digest(token),
    owner,
  ]);
  await fixture(from.db);
  const rows = await snapshot(from.db);
  assert.equal(rows.length, 2);
  const expected = Number(rows[0].events);
  await smoke(from.db, baseline.buildApp, expected);
  await measure(from.db, "Before indexes");
  const backup = postgres("pg_dump", from.database);
  await migrateLocal(from.db);
  await migrateLocal(from.db);
  await measure(from.db, "After indexes");
  assert.deepEqual(await snapshot(from.db), rows);
  await smoke(from.db, buildApp, expected);
  await smoke(from.db, baseline.buildApp, expected);
  const restored = await temporary("restore");
  postgres("pg_restore", restored.database, backup);
  assert.deepEqual(await snapshot(restored.db), rows);
  await smoke(restored.db, baseline.buildApp, expected);
  await migrateLocal(restored.db);
  await smoke(restored.db, buildApp, expected);
  assert.deepEqual(await snapshot(restored.db), rows);
  console.log(
    "Rollback, restore and re-upgrade passed",
    rows.map(({ events, items }) => ({ events, items })),
  );
} finally {
  for (const [name, db] of created) {
    await db.$client.end();
    await admin.$client.query(`drop database ${name}`);
  }
  await admin.$client.end();
}
