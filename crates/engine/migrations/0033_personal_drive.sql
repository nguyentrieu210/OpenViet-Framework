-- Personal Cloud is recovered with the database, never from a tenant document import.
CREATE TABLE ovf.drive_item (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  owner_id text NOT NULL,
  metadata jsonb NOT NULL,
  body bytea,
  PRIMARY KEY (tenant_id,id),
  CHECK ((metadata->>'id')::uuid = id),
  CHECK ((metadata->>'folder')::boolean = (body IS NULL)),
  CHECK (octet_length(body) <= 5242880 AND octet_length(body) = (metadata->>'size')::int)
);
CREATE INDEX drive_by_owner ON ovf.drive_item (tenant_id,owner_id);
-- Transactional receipts double as a metadata-only change log. No filenames or bytes.
CREATE TABLE ovf.drive_event (
  tenant_id uuid NOT NULL,
  owner_id text NOT NULL,
  operation uuid NOT NULL,
  item_id uuid NOT NULL,
  fingerprint text NOT NULL,
  revision bigint NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,owner_id,operation)
);
ALTER TABLE ovf.drive_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.drive_item FORCE ROW LEVEL SECURITY;
ALTER TABLE ovf.drive_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.drive_event FORCE ROW LEVEL SECURITY;
CREATE POLICY drive_tenant ON ovf.drive_item
  USING (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);
CREATE POLICY drive_event_tenant ON ovf.drive_event
  USING (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);
