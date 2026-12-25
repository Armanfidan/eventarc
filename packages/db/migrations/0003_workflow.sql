CREATE TABLE blueprints(org text REFERENCES organisations ON DELETE CASCADE,id uuid DEFAULT gen_random_uuid(),PRIMARY KEY(org,id));
CREATE TABLE blueprint_versions(
 org text, blueprint uuid, id uuid DEFAULT gen_random_uuid(), revision int NOT NULL,
 name text NOT NULL, status text NOT NULL CHECK(status IN ('draft','published','archived')),
 PRIMARY KEY(org,id), UNIQUE(org,blueprint,revision),
 FOREIGN KEY(org,blueprint) REFERENCES blueprints ON DELETE CASCADE
);
CREATE UNIQUE INDEX one_live ON blueprint_versions(org,blueprint) WHERE status='published';
CREATE UNIQUE INDEX one_draft ON blueprint_versions(org,blueprint) WHERE status='draft';
CREATE TABLE template_items(
 org text, version uuid, id uuid DEFAULT gen_random_uuid(),parent uuid,
 kind text CHECK(kind IN ('milestone','task')) NOT NULL,title text NOT NULL,
 position int NOT NULL, offset_days int NOT NULL, role uuid, predecessor uuid,
 PRIMARY KEY(org,version,id),UNIQUE(org,version,position),
 FOREIGN KEY(org,version) REFERENCES blueprint_versions ON DELETE CASCADE,
 FOREIGN KEY(org,role) REFERENCES roles,
 FOREIGN KEY(org,version,parent) REFERENCES template_items,
 FOREIGN KEY(org,version,predecessor) REFERENCES template_items
);
ALTER TABLE demo.events ADD UNIQUE(organisation,id);
CREATE TABLE event_versions(
 org text,event uuid, version uuid NOT NULL,creator text REFERENCES users NOT NULL,
 PRIMARY KEY(org,event),UNIQUE(org,event,version),
 FOREIGN KEY(org,event) REFERENCES demo.events(organisation,id) ON DELETE CASCADE,
 FOREIGN KEY(org,version) REFERENCES blueprint_versions
);
CREATE TABLE work_items(
 org text,event uuid,version uuid NOT NULL,source uuid NOT NULL,id uuid DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK(kind IN ('task','milestone')),title text NOT NULL,position int NOT NULL,
 parent uuid,due date NOT NULL,offset_days int NOT NULL,
 completed_at timestamptz,completed_by text REFERENCES users,
 PRIMARY KEY(org,event,id),UNIQUE(org,event,source),
 FOREIGN KEY(org,event,version) REFERENCES event_versions(org,event,version) ON DELETE CASCADE,
 FOREIGN KEY(org,version,source) REFERENCES template_items,
 FOREIGN KEY(org,event,parent) REFERENCES work_items
);
CREATE TABLE assignments(
 org text,event uuid,item uuid, role uuid, actor text REFERENCES users,
 PRIMARY KEY(org,event,item), CHECK((role IS NULL)<>(actor IS NULL)),
 FOREIGN KEY(org,event,item) REFERENCES work_items ON DELETE CASCADE,
 FOREIGN KEY(org,role) REFERENCES roles
);
CREATE TABLE dependencies(
 org text,event uuid,item uuid,predecessor uuid,
 PRIMARY KEY(org,event,item,predecessor),CHECK(item<>predecessor),
 FOREIGN KEY(org,event,item) REFERENCES work_items ON DELETE CASCADE,
 FOREIGN KEY(org,event,predecessor) REFERENCES work_items ON DELETE CASCADE
);
CREATE TABLE activity(
 org text,event uuid,id uuid DEFAULT gen_random_uuid(),item uuid,
 actor text REFERENCES users NOT NULL,action text NOT NULL,created timestamptz DEFAULT clock_timestamp(),
 PRIMARY KEY(org,event,id),FOREIGN KEY(org,event) REFERENCES event_versions ON DELETE CASCADE
);
CREATE TABLE workflow_outbox(
 org text,event uuid,entry uuid,delivered timestamptz,
 PRIMARY KEY(org,event,entry),FOREIGN KEY(org,event,entry) REFERENCES activity ON DELETE CASCADE
);
CREATE INDEX pending_workflow ON workflow_outbox(org) WHERE delivered IS NULL;
-- A starter version assigns its work directly to the event creator.
DO $$
DECLARE tenant text; bp uuid; v uuid; m uuid; t uuid;
BEGIN
 FOR tenant IN SELECT id FROM organisations LOOP
 INSERT INTO blueprints(org) VALUES(tenant) RETURNING id INTO bp;
 INSERT INTO blueprint_versions(org,blueprint,revision,name,status) VALUES(tenant,bp,1,'Venue confirmation','published') RETURNING id INTO v;
 INSERT INTO template_items(org,version,kind,title,position,offset_days) VALUES(tenant,v,'milestone','Venue secured',0,-30) RETURNING id INTO m;
 INSERT INTO template_items(org,version,parent,kind,title,position,offset_days) VALUES(tenant,v,m,'task','Confirm the venue',1,-45) RETURNING id INTO t;
 INSERT INTO template_items(org,version,parent,kind,title,position,offset_days,predecessor) VALUES(tenant,v,m,'task','Sign venue agreement',2,-30,t);
 END LOOP;
END $$;
