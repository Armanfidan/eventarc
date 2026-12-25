-- Keep the previous fixed-offset projection for upgrade compatibility. The live
-- projection follows the rule hierarchy immediately, including disabling a rule.
ALTER TABLE scheduled_reminders RENAME TO legacy_reminders;
CREATE VIEW scheduled_reminders AS
 SELECT w.org,w.event,w.id AS item,w.due_at-make_interval(hours=>(r.settings->>'before')::integer) AS run_at
 FROM work_items w JOIN effective_rules r USING(org,event)
 WHERE r.state IN ('active','delivered') AND (r.settings->>'before')::integer>0
 AND w.kind='task' AND (w.completed_at IS NULL OR w.review) AND w.due_at>now();

CREATE OR REPLACE VIEW eligible_notifications AS
 SELECT n.* FROM notifications n JOIN memberships m USING(org,actor)
 WHERE (n.kind NOT IN ('assignment','reminder') OR EXISTS(
 SELECT FROM notification_targets t WHERE t.org=n.org AND t.event=n.event AND t.item=n.item AND t.actor=n.actor
 AND t.generation::text=split_part(n.source,':',1)))
 AND (n.kind!='overdue' OR m.permission!='member')
 AND (n.kind NOT IN ('overdue','reminder') OR EXISTS(
 SELECT FROM effective_rules r JOIN work_items w USING(org,event)
 JOIN assignments a ON (a.org,a.event,a.item)=(w.org,w.event,w.id)
 WHERE (w.org,w.event,w.id)=(n.org,n.event,n.item) AND r.state IN ('active','delivered')
 AND (w.completed_at IS NULL OR w.review)
 AND n.source=concat_ws(':',a.generation,r.version,trunc(extract(epoch FROM w.due_at)*1000)::bigint)));
