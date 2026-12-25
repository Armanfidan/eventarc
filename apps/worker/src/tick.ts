import { runtime } from "../../api/src/config";
import { transport } from "./transport";

import type { Database } from "../../../packages/db/src";
import { digest, secret } from "../../api/src/auth";
import { deliverNext, scheduleDue } from "../../api/src/delivery";
import { mailContent } from "../../api/src/mail";
import { transaction } from "../../api/src/team";

export function createWorker(db: Database) {
  const { smtp, from } = transport(runtime.hosted);
  async function deliver() {
    return transaction(db, async (c) => {
      const {
        rows: [job],
      } = await c.query(`select o.*,i.email,g.name from invitation_outbox o
 join invitations i on o.org=i.org and i.id=o.invitation join organisations g on g.id=o.org
 where o.sent is null and attempts<6 and retry_at<=now() and i.accepted is null and i.expires>now()
 order by retry_at limit 1 for update of o,i skip locked`);
      if (!job) return false;
      const token = secret();
      const args = [job.org, job.invitation];
      try {
        await smtp.sendMail({
          from,
          to: job.email,
          subject: `Join ${job.name}`,
          ...mailContent(
            job.name,
            [`You have been invited to ${job.name}. Sign in with ${job.email} within 48 hours.`],
            "Join",
            `${runtime.hosted ? runtime.origin : job.origin}/#invite=${token}`,
          ),
        });
      } catch {
        await c.query(
          "update invitation_outbox set attempts=attempts+1,retry_at=now()+interval '10 seconds'*power(2,attempts) where org=$1 and invitation=$2",
          args,
        );
        return true;
      }
      await c.query("update invitations set hash=$3 where org=$1 and id=$2", [
        ...args,
        digest(token),
      ]);
      await c.query("update invitation_outbox set sent=now() where org=$1 and invitation=$2", args);
      return true;
    });
  }

  async function heartbeat(failed = false) {
    await db.$client.query(
      `insert into worker_health(name,heartbeat,last_failure) values ('delivery',now(),case when $1 then now() end)
  on conflict(name) do update set heartbeat=now(),last_failure=coalesce(excluded.last_failure,worker_health.last_failure)`,
      [failed],
    );
  }

  async function tick(scan: boolean, stop: () => boolean, batch = 50) {
    try {
      await db.$client.query("update workflow_outbox set delivered=now() where delivered is null");
      if (scan) {
        await db.$client.query("delete from sessions where expires<=now()");
        await scheduleDue(db, new Date());
      }
      let invitations = true;
      let notifications = true;
      for (let i = 0; i < batch && !stop(); i++) {
        if (invitations) invitations = await deliver();
        if (notifications && !stop())
          notifications = await deliverNext(
            db,
            (mail) => smtp.sendMail({ ...mail, from }),
            new Date(),
            runtime.origin,
          );
        if (!invitations && !notifications) break;
      }
      if (scan) await heartbeat();
    } catch (error) {
      await heartbeat(true).catch(() => {});
      throw error;
    }
  }
  return { tick, close: () => smtp.close() };
}
