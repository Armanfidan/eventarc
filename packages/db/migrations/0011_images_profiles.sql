CREATE TABLE event_images (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 org text NOT NULL REFERENCES organisations ON DELETE CASCADE,
 jpeg bytea NOT NULL CHECK(octet_length(jpeg) BETWEEN 4 AND 600000)
);
ALTER TABLE event_versions ADD cover_image uuid REFERENCES event_images DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE user_profiles (
 actor text PRIMARY KEY REFERENCES users ON DELETE CASCADE,
 username text NOT NULL,
 contact text NOT NULL,
 details text NOT NULL DEFAULT '',
 photo bytea,
 photo_id uuid UNIQUE,
 CHECK(octet_length(photo)<=150000)
);
CREATE UNIQUE INDEX profile_username ON user_profiles(lower(username));
CREATE UNIQUE INDEX profile_contact ON user_profiles(lower(contact));
