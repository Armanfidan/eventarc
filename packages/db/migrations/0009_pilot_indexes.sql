CREATE INDEX assignment_person ON assignments (org,actor,event) WHERE actor IS NOT NULL;
CREATE INDEX assignment_role ON assignments (org,role,event) WHERE role IS NOT NULL;
CREATE INDEX dependency_successors ON dependencies (org,event,predecessor);
CREATE INDEX open_deadlines ON work_items (org,due_at,event) WHERE completed_at IS NULL OR review;
CREATE INDEX work_order ON work_items (org,event,position);
CREATE INDEX actor_roles ON role_memberships (org,actor,role);
CREATE INDEX invitation_dispatch ON invitation_outbox (retry_at) WHERE sent IS NULL AND attempts<6;
CREATE INDEX active_events ON event_versions (org,event) WHERE state IN ('active','delivered');
CREATE INDEX activity_timeline ON activity (org,event,created DESC);
CREATE TABLE worker_health (
  name text PRIMARY KEY,
  heartbeat timestamptz NOT NULL,
  last_failure timestamptz
);
