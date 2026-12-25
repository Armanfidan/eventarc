import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";

export type Login = { issuer: string; subject: string; email: string; name: string };

// Subjects are scoped to the issuer. Never infer account ownership from a matching email.
export async function resolveIdentity(c: PoolClient, login: Login, hosted: boolean) {
  const { issuer, subject, email, name } = login;
  let id = subject;
  if (hosted) {
    await c.query("select pg_advisory_xact_lock(hashtextextended($1, 90216))", [
      JSON.stringify([issuer, subject]),
    ]);
    const {
      rows: [identity],
    } = await c.query("select actor from oidc_identities where issuer=$1 and subject=$2", [
      issuer,
      subject,
    ]);
    if (!identity) {
      id = randomUUID();
      await c.query("insert into users(id,email,name) values($1,$2,$3)", [id, email, name]);
      await c.query("insert into oidc_identities(issuer,subject,actor) values($1,$2,$3)", [
        issuer,
        subject,
        id,
      ]);
      return id;
    }
    id = identity.actor;
  }
  await c.query(
    `insert into users(id,email,name) values($1,$2,$3) on conflict(id) do update set email=excluded.email,
 name=case when exists(select 1 from user_profiles where actor=excluded.id) then users.name else excluded.name end`,
    [id, email, name],
  );
  return id;
}
