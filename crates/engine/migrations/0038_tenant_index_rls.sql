-- Worker discovery reads tenant ids before any tenant scope exists. Writes stay tenant-scoped,
-- and with no DELETE policy no role subject to RLS can remove another tenant's discovery row.
ALTER TABLE ovf.tenant_index ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.tenant_index FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_index_discovery ON ovf.tenant_index FOR SELECT USING (true);
CREATE POLICY tenant_index_insert ON ovf.tenant_index FOR INSERT
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY tenant_index_update ON ovf.tenant_index FOR UPDATE
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
