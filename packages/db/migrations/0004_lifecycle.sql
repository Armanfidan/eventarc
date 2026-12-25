ALTER TABLE blueprint_versions ADD fields jsonb NOT NULL DEFAULT '[]', ADD lock_version int NOT NULL DEFAULT 0;
ALTER TABLE template_items DROP CONSTRAINT template_items_kind_check,
 ADD CHECK(kind IN ('milestone','checkpoint','task')), ADD spec jsonb;
ALTER TABLE work_items DROP CONSTRAINT work_items_kind_check,
 ADD CHECK(kind IN ('milestone','checkpoint','task')), ADD spec jsonb,
 ADD due_at timestamptz, ADD override_at timestamptz, ADD review boolean NOT NULL DEFAULT false,
 ADD pending boolean NOT NULL DEFAULT false;
ALTER TABLE event_versions ADD description text NOT NULL DEFAULT '', ADD custom jsonb NOT NULL DEFAULT '{}',
 ADD timezone text NOT NULL DEFAULT 'Europe/London', ADD starts timestamptz, ADD ends timestamptz,
 ADD state text NOT NULL DEFAULT 'draft' CHECK(state in ('draft','active','delivered','closed','cancelled')),
 ADD revision int NOT NULL DEFAULT 0;
UPDATE event_versions v SET starts=(e.day+time '20:00') AT TIME ZONE v.timezone,state=CASE WHEN e.draft THEN 'draft' ELSE 'active' END FROM demo.events e WHERE e.id=v.event;
ALTER TABLE event_versions ALTER starts SET NOT NULL;
UPDATE template_items t SET spec=jsonb_build_object('kind',kind,'parent',case when kind='task' then 0 end,
 'mode',case when kind='task' then 'manual' else 'automatic' end,'required',true,'priority','Normal','gate','delivery','anchor','start','unit','days','offset',offset_days,
 'needs',coalesce((select jsonb_build_array(p.position) from template_items p where p.id=t.predecessor),'[]'));
UPDATE work_items w SET spec=t.spec,due_at=(w.due+time '20:00') AT TIME ZONE 'Europe/London' FROM template_items t WHERE t.id=w.source;
ALTER TABLE work_items ALTER due_at SET NOT NULL;
CREATE TABLE scheduled_reminders(org text,event uuid,item uuid,run_at timestamptz NOT NULL,
 PRIMARY KEY(org,event,item), FOREIGN KEY(org,event,item) REFERENCES work_items ON DELETE CASCADE);
