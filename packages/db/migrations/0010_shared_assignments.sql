-- Preserve existing assignments. Empty selections have no implicit owner.
ALTER TABLE assignments DROP CONSTRAINT assignments_check,
  ADD extra_roles uuid[] NOT NULL DEFAULT '{}',
  ADD extra_people text[] NOT NULL DEFAULT '{}';

CREATE OR REPLACE VIEW notification_targets AS
 SELECT a.org,a.event,a.item,a.generation,m.actor
 FROM assignments a JOIN memberships m ON m.org=a.org
 AND (a.actor=m.actor OR m.actor=ANY(a.extra_people) OR EXISTS (
   SELECT FROM role_memberships rm WHERE rm.org=m.org AND rm.actor=m.actor
   AND (rm.role=a.role OR rm.role=ANY(a.extra_roles))));

CREATE OR REPLACE FUNCTION notify_role_member() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO notifications(org,event,item,actor,kind,source,message)
 SELECT a.org,a.event,a.item,NEW.actor,'assignment',a.generation::text,'Assigned through your role'
 FROM assignments a JOIN work_items w ON (w.org,w.event,w.id)=(a.org,a.event,a.item)
 JOIN event_versions v ON (v.org,v.event)=(a.org,a.event)
 WHERE a.org=NEW.org AND (a.role=NEW.role OR NEW.role=ANY(a.extra_roles)) AND v.state IN ('active','delivered')
 AND w.spec->>'mode'<>'automatic' AND (w.completed_at IS NULL OR w.review) ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
