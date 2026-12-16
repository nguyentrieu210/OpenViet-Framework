CREATE TABLE ovf.account_appearance (
    identity_key text PRIMARY KEY CHECK (identity_key ~ '^[0-9a-f]{64}$'),
    revision bigint NOT NULL CHECK (revision > 0),
    theme text NOT NULL CHECK (theme IN ('light','dark','enterprise')),
    palette text NOT NULL CHECK (palette IN ('classic','rose','iris','sky','mint','amber','dusk'))
);
ALTER TABLE ovf.account_appearance ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.account_appearance FORCE ROW LEVEL SECURITY;
CREATE POLICY account_appearance_owner ON ovf.account_appearance
 USING (identity_key = nullif(current_setting('app.identity_key',true),''))
 WITH CHECK (identity_key = nullif(current_setting('app.identity_key',true),''));
