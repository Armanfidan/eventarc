CREATE TABLE notification_preferences(
 org text, actor text, instant boolean NOT NULL DEFAULT false, scheduled boolean NOT NULL DEFAULT true,
 popups boolean NOT NULL DEFAULT true, PRIMARY KEY(org,actor),
 FOREIGN KEY(org,actor) REFERENCES memberships ON DELETE CASCADE
);
CREATE TABLE notification_rules(
 org text REFERENCES organisations ON DELETE CASCADE, blueprint uuid, event uuid,
 version uuid NOT NULL DEFAULT gen_random_uuid(), settings jsonb NOT NULL, changed timestamptz NOT NULL DEFAULT now(),
 CHECK (num_nonnulls(blueprint,event)<=1), UNIQUE NULLS NOT DISTINCT(org,blueprint,event),
 FOREIGN KEY(org,blueprint) REFERENCES blueprints ON DELETE CASCADE,
 FOREIGN KEY(org,event) REFERENCES event_versions ON DELETE CASCADE
);
ALTER TABLE assignments ADD generation uuid DEFAULT gen_random_uuid() NOT NULL;
CREATE TABLE notifications(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org text NOT NULL,event uuid NOT NULL,item uuid,
 actor text NOT NULL,kind text NOT NULL CHECK(kind IN ('assignment','ping','reminder','overdue','summary')),
 source text NOT NULL, message text NOT NULL, created timestamptz NOT NULL DEFAULT clock_timestamp(), seen boolean NOT NULL DEFAULT false,
 email_state text NOT NULL DEFAULT 'pending' CHECK(email_state IN ('pending','sent','cancelled','failed','off')),
 attempts int NOT NULL DEFAULT 0, retry_at timestamptz DEFAULT now(), sent timestamptz,
 UNIQUE(org,event,actor,kind,source),
 FOREIGN KEY(org,actor) REFERENCES memberships ON DELETE CASCADE,
 FOREIGN KEY(org,event) REFERENCES event_versions ON DELETE CASCADE,
 FOREIGN KEY(org,event,item) REFERENCES work_items ON DELETE CASCADE
);
CREATE INDEX notification_inbox ON notifications(org,actor,created DESC);
CREATE INDEX notification_dispatch ON notifications(retry_at) WHERE email_state='pending';
CREATE INDEX ping_throttle ON activity(org,actor,created) WHERE action='pinged';
CREATE VIEW notification_targets AS
 SELECT a.org,a.event,a.item,a.generation,m.actor FROM assignments a JOIN memberships m ON m.org=a.org
 AND (a.actor=m.actor OR EXISTS(SELECT FROM role_memberships rm WHERE rm.org=m.org AND rm.actor=m.actor AND rm.role=a.role));
CREATE VIEW eligible_notifications AS
 SELECT n.* FROM notifications n JOIN memberships m USING(org,actor)
 WHERE n.kind NOT IN ('assignment','reminder') OR EXISTS(
 SELECT FROM notification_targets t WHERE t.org=n.org AND t.event=n.event AND t.item=n.item AND t.actor=n.actor
 AND t.generation::text=split_part(n.source,':',1));
CREATE VIEW effective_rules AS
 SELECT v.org,v.event,b.blueprint,v.timezone,v.creator,v.state,e.name,r.version,r.settings,r.changed
 FROM event_versions v JOIN demo.events e ON e.id=v.event
 JOIN blueprint_versions b ON b.org=v.org AND b.id=v.version
 JOIN LATERAL (SELECT * FROM notification_rules r WHERE r.org=v.org
 AND (r.event=v.event OR r.blueprint=b.blueprint OR (r.blueprint IS NULL AND r.event IS NULL))
 ORDER BY (r.event IS NOT NULL) DESC,(r.blueprint IS NOT NULL) DESC LIMIT 1) r ON true;
-- Inbox writes and their email outbox share the workflow transaction.
CREATE FUNCTION notify_activity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.action='pinged' THEN
   INSERT INTO notifications(org,event,item,actor,kind,source,message)
   SELECT NEW.org,NEW.event,NEW.item,NEW.recipient,'ping',NEW.id::text,
     u.name||' · '||coalesce(nullif(NEW.note,''),'Please check this task') FROM users u WHERE u.id=NEW.actor;
 ELSIF NEW.action IN ('event.active','task.created','assignment.changed') THEN
   INSERT INTO notifications(org,event,item,actor,kind,source,message)
   SELECT t.org,t.event,t.item,t.actor,'assignment',t.generation::text,'Assigned to you'
   FROM notification_targets t JOIN work_items w ON (w.org,w.event,w.id)=(t.org,t.event,t.item)
   WHERE t.org=NEW.org AND t.event=NEW.event AND (NEW.item IS NULL OR NEW.item=t.item)
   AND w.spec->>'mode'<>'automatic' AND (w.completed_at IS NULL OR w.review)
   ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER activity_inbox AFTER INSERT ON activity FOR EACH ROW EXECUTE FUNCTION notify_activity();
CREATE FUNCTION notify_role_member() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO notifications(org,event,item,actor,kind,source,message)
 SELECT a.org,a.event,a.item,NEW.actor,'assignment',a.generation::text,'Assigned through your role'
 FROM assignments a JOIN work_items w ON (w.org,w.event,w.id)=(a.org,a.event,a.item)
 JOIN event_versions v ON (v.org,v.event)=(a.org,a.event)
 WHERE a.org=NEW.org AND a.role=NEW.role AND v.state IN ('active','delivered')
 AND w.spec->>'mode'<>'automatic' AND (w.completed_at IS NULL OR w.review) ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER role_inbox AFTER INSERT ON role_memberships FOR EACH ROW EXECUTE FUNCTION notify_role_member();
INSERT INTO notifications(org,event,item,actor,kind,source,message,created,seen,email_state)
 SELECT a.org,a.event,a.item,a.recipient,'ping',a.id::text,u.name||' · '||coalesce(a.note,'Please check this task'),a.created,a.seen,'off'
 FROM activity a JOIN memberships m ON m.org=a.org AND m.actor=a.recipient JOIN users u ON u.id=a.actor WHERE a.action='pinged';
