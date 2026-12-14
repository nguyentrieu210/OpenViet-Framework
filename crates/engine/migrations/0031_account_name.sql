-- The account owner writes once. Active directory entries can project the name,
-- without copying it into tenant backups or exposing another tenant's grants.
CREATE TABLE ovf.account_name (
    identity_key text PRIMARY KEY CHECK (identity_key ~ '^[0-9a-f]{64}$'),
    revision bigint NOT NULL CHECK (revision > 0),
    display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100)
);
ALTER TABLE ovf.account_name ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.account_name FORCE ROW LEVEL SECURITY;
CREATE POLICY account_name_owner ON ovf.account_name
 USING (identity_key = nullif(current_setting('app.identity_key',true),''))
 WITH CHECK (identity_key = nullif(current_setting('app.identity_key',true),''));
CREATE POLICY account_name_directory ON ovf.account_name FOR SELECT
 USING (EXISTS (
    SELECT 1 FROM ovf.identity_membership m JOIN ovf.tenant_user u USING (tenant_id,user_id)
    WHERE m.identity_key = account_name.identity_key
      AND m.tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid
      AND m.status = 'active' AND u.status = 'active'
 ));
