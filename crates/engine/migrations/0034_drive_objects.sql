-- Old rows keep their bytes until a verified copy is in the private object store.
ALTER TABLE ovf.drive_item ADD COLUMN external_body boolean NOT NULL DEFAULT false;
ALTER TABLE ovf.drive_item DROP CONSTRAINT drive_item_check1;
ALTER TABLE ovf.drive_item ADD CONSTRAINT drive_item_storage CHECK (
  CASE WHEN (metadata->>'folder')::boolean THEN body IS NULL AND NOT external_body
       ELSE (body IS NULL) = external_body END
);
CREATE TABLE ovf.drive_transfer (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  owner_id text NOT NULL,
  prefix uuid NOT NULL,
  manifest jsonb NOT NULL,
  next_part integer NOT NULL DEFAULT 0,
  phase text NOT NULL CHECK (phase IN ('open','ready','deleting')),
  updated timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(tenant_id,id)
);
CREATE INDEX drive_transfer_expiry ON ovf.drive_transfer(tenant_id,phase,updated);
ALTER TABLE ovf.drive_transfer ENABLE ROW LEVEL SECURITY;
ALTER TABLE ovf.drive_transfer FORCE ROW LEVEL SECURITY;
CREATE POLICY drive_transfer_tenant ON ovf.drive_transfer
  USING (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);
