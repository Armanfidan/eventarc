import { runtime } from "../../api/src/config";
import { connectRuntime } from "../../../packages/db/src";

const db = connectRuntime();
try {
  const {
    rows: [status],
  } = await db.$client.query(`with pending as (
 select retry_at from notifications where email_state='pending'
 union all select retry_at from invitation_outbox o join invitations i on (i.org,i.id)=(o.org,o.invitation)
 where o.sent is null and attempts<6 and i.accepted is null and i.expires>now()
 )
 select
 (select extract(epoch from now()-heartbeat)::int from worker_health where name='delivery') as heartbeat_age_seconds,
 (select last_failure from worker_health where name='delivery') as last_worker_failure,
 (select count(*)::int from pending where retry_at<=now()) as due,
 (select greatest(0,extract(epoch from now()-min(retry_at))::int) from pending) as lag_seconds,
 (select count(*)::int from notifications where email_state='failed') as failed_notifications,
 (select count(*)::int from invitation_outbox o join invitations i on (i.org,i.id)=(o.org,o.invitation)
 where o.sent is null and attempts>=6 and i.accepted is null and i.expires>now()) as failed_invites`);
  const scheduled = process.env.EVENTARC_SCHEDULED === "1";
  const ready = await fetch(process.env.API_READY_URL ?? `http://127.0.0.1:${runtime.port}/ready`, {
    signal: AbortSignal.timeout(3000),
  })
    .then((r) => r.ok)
    .catch(() => false);
  console.log({ ready, ...status });
  if (
    !ready ||
    status.heartbeat_age_seconds === null ||
    status.heartbeat_age_seconds > (scheduled ? 2100 : 45) ||
    status.lag_seconds > (scheduled ? 2100 : 60) ||
    status.failed_notifications ||
    status.failed_invites
  )
    process.exitCode = 1;
} catch {
  console.error("Cannot check the queue. Check PostgreSQL and migration status.");
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
