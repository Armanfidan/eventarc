CREATE TABLE oidc_identities (
  issuer text NOT NULL,
  subject text NOT NULL,
  actor text NOT NULL REFERENCES users ON DELETE CASCADE,
  PRIMARY KEY (issuer, subject),
  UNIQUE (issuer, actor)
);
CREATE INDEX sessions_expiry ON sessions(expires);
