ALTER TABLE work_items ALTER COLUMN source DROP NOT NULL;
ALTER TABLE assignments DROP CONSTRAINT assignments_check,
 ADD CHECK (actor IS NOT NULL OR role IS NOT NULL),
 ADD claimant text REFERENCES users;
ALTER TABLE activity ADD note text, ADD link text, ADD recipient text REFERENCES users, ADD seen boolean NOT NULL DEFAULT false;
CREATE INDEX unread_pings ON activity(org,recipient) WHERE recipient IS NOT NULL AND NOT seen;
