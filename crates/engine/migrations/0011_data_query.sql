-- Preserve advanced report definitions. Query predicates remain typed at the service boundary.
ALTER TABLE ovf.saved_report ADD COLUMN IF NOT EXISTS query_options jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE ovf.saved_report ADD CONSTRAINT saved_report_query_options_object CHECK (jsonb_typeof(query_options) = 'object');

-- Scope all common paged lists by tenant/doctype and owner before ordering.
CREATE INDEX IF NOT EXISTS document_owner_updated_idx
    ON ovf.document (tenant_id, app, doctype, created_by, updated_at DESC, id);
CREATE INDEX IF NOT EXISTS document_status_updated_idx
    ON ovf.document (tenant_id, app, doctype, status, updated_at DESC, id);
