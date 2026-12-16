-- Global profile data, independent of tenant membership and tenant restores.
CREATE TABLE ovf.identity_avatar (
    identity_key text PRIMARY KEY CHECK (identity_key ~ '^[0-9a-f]{64}$'),
    revision bigint NOT NULL CHECK (revision > 0),
    jpeg bytea CHECK (octet_length(jpeg) BETWEEN 1 AND 131072)
);
ALTER TABLE ovf.identity_avatar ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.identity_avatar FORCE ROW LEVEL SECURITY;
CREATE POLICY avatar_owner ON ovf.identity_avatar
 USING (identity_key = nullif(current_setting('app.identity_key',true),''))
 WITH CHECK (identity_key = nullif(current_setting('app.identity_key',true),''));
