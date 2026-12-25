-- Local Keycloak is the sole issuer. Subject IDs are stable across realm imports.
CREATE TABLE users (id text PRIMARY KEY, email text NOT NULL UNIQUE, name text NOT NULL);
CREATE TABLE sessions (hash text PRIMARY KEY, actor text NOT NULL REFERENCES users, expires timestamptz NOT NULL);
CREATE TABLE organisations (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, name text NOT NULL);
CREATE TABLE memberships (
 org text REFERENCES organisations ON DELETE CASCADE, actor text REFERENCES users,
 permission text NOT NULL CHECK(permission IN ('owner','admin','member')), PRIMARY KEY(org,actor)
);
CREATE UNIQUE INDEX single_owner ON memberships(org) WHERE permission='owner';
CREATE TABLE roles (
 org text REFERENCES organisations ON DELETE CASCADE, id uuid DEFAULT gen_random_uuid(),
 name text NOT NULL, parent uuid, PRIMARY KEY(org,id), UNIQUE(org,name),
 FOREIGN KEY(org,parent) REFERENCES roles(org,id)
);
CREATE TABLE role_memberships (
 org text, role uuid, actor text, PRIMARY KEY(org,role,actor),
 FOREIGN KEY(org,role) REFERENCES roles(org,id) ON DELETE CASCADE,
 FOREIGN KEY(org,actor) REFERENCES memberships ON DELETE CASCADE
);
CREATE TABLE invitations (
 org text REFERENCES organisations ON DELETE CASCADE, id uuid DEFAULT gen_random_uuid(),
 email text NOT NULL, hash text UNIQUE, expires timestamptz NOT NULL DEFAULT now()+interval '48 hours',
 accepted timestamptz, PRIMARY KEY(org,id)
);
CREATE TABLE invitation_roles (
 org text, invitation uuid, role uuid, PRIMARY KEY(org,invitation,role),
 FOREIGN KEY(org,invitation) REFERENCES invitations ON DELETE CASCADE,
 FOREIGN KEY(org,role) REFERENCES roles ON DELETE CASCADE
);
CREATE TABLE invitation_outbox (
 org text, invitation uuid, origin text NOT NULL, attempts int NOT NULL DEFAULT 0,
 retry_at timestamptz NOT NULL DEFAULT now(), sent timestamptz, PRIMARY KEY(org,invitation),
 FOREIGN KEY(org,invitation) REFERENCES invitations ON DELETE CASCADE
);
INSERT INTO users VALUES ('11111111-1111-4111-8111-111111111110','alex@example.test','Alex Morgan');
INSERT INTO organisations VALUES ('aya','AYA Nights'),('lone','Lone Collective');
INSERT INTO memberships SELECT id,'11111111-1111-4111-8111-111111111110','owner' FROM organisations;
UPDATE demo.events SET organisation=CASE organisation WHEN 'AYA Nights' THEN 'aya' ELSE 'lone' END;
ALTER TABLE demo.events ADD FOREIGN KEY(organisation) REFERENCES organisations ON DELETE CASCADE;
