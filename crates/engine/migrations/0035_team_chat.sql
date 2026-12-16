-- The shared room has a nil UUID. Named rooms require explicit membership.
CREATE TABLE ovf.chat_room (
 tenant_id uuid NOT NULL, id uuid NOT NULL CHECK (id <> '00000000-0000-0000-0000-000000000000'),
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 64),
 creator text NOT NULL, members text[] NOT NULL CHECK(cardinality(members) BETWEEN 2 AND 100),
 PRIMARY KEY (tenant_id,id)
);
CREATE TABLE ovf.chat_message (
 tenant_id uuid NOT NULL, room uuid NOT NULL, seq bigint GENERATED ALWAYS AS IDENTITY,
 sender text NOT NULL, operation uuid NOT NULL, body text NOT NULL CHECK(length(body) BETWEEN 1 AND 2000),
 sent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (tenant_id,room,seq), UNIQUE (tenant_id,sender,operation)
);
CREATE INDEX chat_throttle ON ovf.chat_message (tenant_id,sender,sent_at);
CREATE TABLE ovf.chat_seen (
 tenant_id uuid NOT NULL, room uuid NOT NULL, reader text NOT NULL, seq bigint NOT NULL,
 PRIMARY KEY (tenant_id,room,reader)
);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['chat_room','chat_message','chat_seen'] LOOP
   EXECUTE format('ALTER TABLE ovf.%I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE ovf.%I FORCE ROW LEVEL SECURITY',t);
   EXECUTE format('CREATE POLICY chat_tenant ON ovf.%I USING (tenant_id=nullif(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK (tenant_id=nullif(current_setting(''app.tenant_id'',true),'''')::uuid)',t);
 END LOOP;
END $$;
