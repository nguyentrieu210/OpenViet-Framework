ALTER TABLE ovf.document ADD COLUMN approval_chain jsonb;
CREATE OR REPLACE VIEW ovf.live_document WITH (security_invoker = true) AS
    SELECT * FROM ovf.document WHERE deleted_at IS NULL;
