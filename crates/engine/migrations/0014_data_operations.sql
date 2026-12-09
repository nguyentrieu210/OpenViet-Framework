-- Durable transfer staging is deliberately excluded from tenant recovery archives.
CREATE TABLE ovf.data_operation (
 tenant_id uuid NOT NULL, id uuid NOT NULL, created_by text NOT NULL,
 status text NOT NULL, revision bigint NOT NULL,
 lease_token uuid, lease_until timestamptz, expires_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(), record jsonb NOT NULL,
 PRIMARY KEY (tenant_id,id),
 CHECK ((record->>'id')::uuid=id AND (record->>'tenant_id')::uuid=tenant_id),
 CHECK (status IN ('uploading','ready','queued','running','paused','cancelled','completed','completed_with_errors','failed'))
);
CREATE INDEX data_operation_claim_idx ON ovf.data_operation(tenant_id,status,updated_at);
CREATE INDEX data_operation_owner_idx ON ovf.data_operation(tenant_id,created_by,updated_at DESC);
CREATE TABLE ovf.data_operation_chunk (
 tenant_id uuid NOT NULL, operation_id uuid NOT NULL, stream text NOT NULL,
 sequence bigint NOT NULL CHECK (sequence>=0), content bytea NOT NULL,
 sha256 text NOT NULL, first_row bigint NOT NULL DEFAULT 0,last_row bigint NOT NULL DEFAULT 0,
 PRIMARY KEY(tenant_id,operation_id,stream,sequence),
 FOREIGN KEY(tenant_id,operation_id) REFERENCES ovf.data_operation(tenant_id,id) ON DELETE CASCADE,
 CHECK (stream IN ('input','normalized','result','errors','rows')),
 CHECK (octet_length(content)<=33554432)
);
CREATE INDEX data_operation_rows_idx ON ovf.data_operation_chunk(tenant_id,operation_id,stream,first_row,last_row);
CREATE TABLE ovf.data_operation_source (
 tenant_id uuid NOT NULL, operation_id uuid NOT NULL, sequence bigint NOT NULL,
 document_id uuid NOT NULL, bytes bigint NOT NULL, record jsonb NOT NULL,
 PRIMARY KEY(tenant_id,operation_id,sequence),
 FOREIGN KEY(tenant_id,operation_id) REFERENCES ovf.data_operation(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX data_operation_source_document_idx ON ovf.data_operation_source(tenant_id,operation_id,document_id);
CREATE TABLE ovf.data_operation_group (
 tenant_id uuid NOT NULL, operation_id uuid NOT NULL, key_hash text NOT NULL,
 key_text text NOT NULL, ordinal bigint, record jsonb NOT NULL,
 PRIMARY KEY(tenant_id,operation_id,key_hash),
 FOREIGN KEY(tenant_id,operation_id) REFERENCES ovf.data_operation(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX data_operation_group_order_idx ON ovf.data_operation_group(tenant_id,operation_id,ordinal);
DO $$
DECLARE name text;
BEGIN
 FOREACH name IN ARRAY ARRAY['data_operation','data_operation_chunk','data_operation_source','data_operation_group'] LOOP
  EXECUTE format('ALTER TABLE ovf.%I ENABLE ROW LEVEL SECURITY',name);
  EXECUTE format('ALTER TABLE ovf.%I FORCE ROW LEVEL SECURITY',name);
  EXECUTE format('CREATE POLICY tenant_isolation ON ovf.%I USING (tenant_id = nullif(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'',true),'''')::uuid)',name);
 END LOOP;
END $$;
